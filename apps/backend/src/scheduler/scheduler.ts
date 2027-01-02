import type { BootId, Schedule } from '@irrigation/contract';
import type { FastifyBaseLogger } from 'fastify';
import type { ClockJumps } from '../clock-jumps.js';
import type { ClockSync } from '../clock-sync.js';
import type { DeviceGateway, DeviceListener } from '../device/gateway.js';
import type { DeviceBoot, DeviceMirror } from '../device/mirror.js';
import { runKey, type ScheduleRun } from '../device/sent-commands.js';
import type { EventRepository, NewEvent } from '../repositories/events.js';
import type { ScheduleRepository } from '../repositories/schedules.js';
import type { SystemRepository } from '../repositories/system.js';
import type { TapOpener } from '../services/tap-opener.js';
import {
  isAfterLastChange,
  localDate,
  occurrenceAt,
  occurrencesEnded,
  type Occurrence,
} from './occurrences.js';

export const TICK_INTERVAL_MS = 15_000;
/** How far back a missed run is still logged, e.g. after the Pi was off for a while. */
export const LOOK_BACK_DAYS = 7;

/** Why a schedule did not run. After a device restart, the reason is its resetReason. */
export const SKIP_REASONS = {
  inactive: 'INACTIVE',
  /** The backend was running, but could not get the tap opened. */
  offline: 'OFFLINE',
  /** The backend was not running, or was waiting for its clock. */
  notRunning: 'NOT_RUNNING',
} as const;

/**
 * Opens the taps at their scheduled times (DESIGN.md §7). It only sends the open: the event
 * log saves `opened` when the device confirms it. Every tick starts from the database and
 * the device's state, so it needs no special steps after a restart.
 */
export class Scheduler implements DeviceListener {
  private ticking = false;
  private timer: NodeJS.Timeout | undefined;
  /**
   * The windows we have seen but that did not run yet, by runKey. The value is the device's
   * boot when we sent the open, or undefined if it was not sent.
   */
  private readonly waiting = new Map<string, BootId | undefined>();

  constructor(
    private readonly schedules: ScheduleRepository,
    private readonly system: SystemRepository,
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly gateway: DeviceGateway,
    private readonly opener: TapOpener,
    private readonly clockSync: ClockSync,
    private readonly clockJumps: ClockJumps,
    private readonly log: FastifyBaseLogger,
  ) {}

  private isUnanswered(schedule: Schedule, run: ScheduleRun): boolean {
    return this.gateway.sent
      .list(schedule.tapId)
      .some((sent) => sent.run && runKey(sent.run) === runKey(run));
  }

  private skip(
    { tapId }: Schedule,
    run: ScheduleRun,
    start: Date,
    cause: Pick<NewEvent, 'source' | 'reason'>,
    now: Date,
  ): void {
    const scheduledAt = start.toISOString();
    this.events.add({ tapId, type: 'skipped', ...run, ...cause, scheduledAt }, now);
    this.waiting.delete(runKey(run));
    this.log.info({ tapId, ...run, ...cause }, 'schedule skipped');
  }

  /** The device is ready, so open the tap until the end of the window. */
  private openUntil(
    { tapId }: Schedule,
    run: ScheduleRun,
    end: Date,
    { bootId }: DeviceBoot,
    now: Date,
  ): void {
    const { open, endsAt } = this.opener.expected(tapId);
    const settled = this.gateway.sent.list(tapId).length === 0;
    if (settled && open && endsAt && endsAt >= end) {
      this.events.add({ tapId, type: 'opened', source: 'schedule', ...run, bootId }, now);
      this.waiting.delete(runKey(run));
      this.log.info({ tapId, ...run }, 'schedule started: the tap is already open long enough');
      return;
    }
    const durationSec = Math.ceil((end.getTime() - now.getTime()) / 1000);
    const commandId = this.opener.open(tapId, durationSec, run);
    if (commandId === undefined) return;
    this.waiting.set(runKey(run), bootId);
    this.log.info({ tapId, ...run, commandId }, 'schedule open sent');
  }

  private handleCurrent(
    schedule: Schedule,
    run: ScheduleRun,
    { start, end }: Occurrence,
    now: Date,
  ): void {
    if (this.isUnanswered(schedule, run)) return;
    if (!this.system.isActive()) {
      const cause = { source: 'schedule', reason: SKIP_REASONS.inactive } as const;
      this.skip(schedule, run, start, cause, now);
      return;
    }

    const sentToBoot = this.waiting.get(runKey(run));
    this.waiting.set(runKey(run), sentToBoot);
    const { online, active, boot } = this.mirror.snapshot();
    if (!online || !active || !boot) return; // Not ready: the next tick tries again.

    // Opening the valve may be what restarted the device, so trying again could go on forever.
    if (sentToBoot !== undefined && sentToBoot !== boot.bootId) {
      this.skip(schedule, run, start, { source: 'boot', reason: boot.resetReason }, now);
      return;
    }
    this.openUntil(schedule, run, end, boot, now);
  }

  private handleMissed(
    schedule: Schedule,
    run: ScheduleRun,
    { start }: Occurrence,
    now: Date,
  ): void {
    if (this.isUnanswered(schedule, run)) return; // Sent just before the end.
    const seen = this.waiting.has(runKey(run));
    const reason = seen ? SKIP_REASONS.offline : SKIP_REASONS.notRunning;
    this.skip(schedule, run, start, { source: 'schedule', reason }, now);
  }

  private handleSchedule(schedule: Schedule, attempted: ReadonlySet<string>, now: Date): void {
    const toDo = (occurrence: Occurrence): ScheduleRun | undefined => {
      const run = { scheduleId: schedule.id, occurrenceDate: occurrence.date };
      if (!attempted.has(runKey(run)) && isAfterLastChange(schedule, occurrence)) return run;
      this.waiting.delete(runKey(run));
      return undefined;
    };

    for (const occurrence of occurrencesEnded(schedule, now, LOOK_BACK_DAYS)) {
      const run = toDo(occurrence);
      if (run) this.handleMissed(schedule, run, occurrence, now);
    }
    const current = occurrenceAt(schedule, now);
    const run = current && toDo(current);
    if (run) this.handleCurrent(schedule, run, current, now);
  }

  private handleSchedules(now: Date): void {
    const attempted = new Set(
      this.events.listAttempted(localDate(now, -LOOK_BACK_DAYS)).map(runKey),
    );
    for (const schedule of this.schedules.list()) {
      if (!schedule.enabled) continue;
      try {
        this.handleSchedule(schedule, attempted, now);
      } catch (error) {
        // The other schedules must still run.
        this.log.error({ err: error, scheduleId: schedule.id }, 'handling a schedule failed');
      }
    }
  }

  /** Does nothing if the previous tick is still running: sending can cause a new one. */
  tick(): void {
    if (this.ticking || !this.clockSync.isSynced()) return;
    this.ticking = true;
    try {
      this.handleSchedules(this.clockJumps.check());
    } catch (error) {
      this.log.error({ err: error }, 'scheduler tick failed');
    } finally {
      this.ticking = false;
    }
  }

  /** The device may have just become ready. The event log has already handled its report. */
  stateChanged(): void {
    this.tick();
  }

  start(): void {
    this.tick();
    this.timer = setInterval(() => {
      this.tick();
    }, TICK_INTERVAL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
