import {
  ERROR_CODES,
  findOverlap,
  type Schedule,
  type ScheduleId,
  type ScheduleInput,
  type ScheduleOverlapError,
  type ScheduleResponse,
  type TapId,
} from '@irrigation/contract';
import type { Clock } from '../clock.js';
import type { ClockSync } from '../clock-sync.js';
import { AppError } from '../errors.js';
import { runKey } from '../device/sent-commands.js';
import type { EventRepository } from '../repositories/events.js';
import type { ScheduleRepository } from '../repositories/schedules.js';
import type { TapRepository } from '../repositories/taps.js';
import { localDate, nextRunAt } from '../scheduler/occurrences.js';
import { unknownTap } from './taps.js';

function scheduleNotFound(tapId: TapId, id: ScheduleId): AppError {
  return new AppError(
    404,
    ERROR_CODES.SCHEDULE_NOT_FOUND,
    `Tap ${String(tapId)} has no schedule ${String(id)}`,
  );
}

function scheduleOverlap({ id, days, startTime, durationSec }: Schedule): AppError {
  const details: ScheduleOverlapError['details'] = {
    conflictsWith: { id, days, startTime, durationSec },
  };
  return new AppError(
    409,
    ERROR_CODES.SCHEDULE_OVERLAP,
    `Overlaps schedule ${String(id)} of the same tap (${days.join(', ')} at ${startTime})`,
    details,
  );
}

/**
 * Schedule rules (DESIGN.md §2). Every method is synchronous, so nothing can
 * change the schedules between the overlap check and the write.
 */
export class ScheduleService {
  constructor(
    private readonly taps: TapRepository,
    private readonly schedules: ScheduleRepository,
    private readonly events: EventRepository,
    private readonly clock: Clock,
    private readonly clockSync: ClockSync,
  ) {}

  /**
   * Before every change. The scheduler compares `updatedAt` with the start of a run, so it
   * must not be saved with a wrong time.
   */
  private requireChangeable(tapId: TapId): void {
    if (!this.taps.find(tapId)) throw unknownTap(tapId);
    if (!this.clockSync.isSynced()) {
      throw new AppError(
        409,
        ERROR_CODES.CLOCK_NOT_SYNCED,
        'Schedules cannot be changed until the clock is synced',
      );
    }
  }

  /** Returns a function, so that a list reads the events only once. */
  private nextRunAdder(): (schedule: Schedule) => ScheduleResponse {
    const now = this.clock.now();
    const synced = this.clockSync.isSynced(); // Without the right time, we do not know.
    const attempted = new Set(this.events.listAttempted(localDate(now)).map(runKey));
    return (schedule) => {
      const isDone = (occurrenceDate: string) =>
        attempted.has(runKey({ scheduleId: schedule.id, occurrenceDate }));
      const next = synced ? nextRunAt(schedule, now, isDone) : undefined;
      return { ...schedule, nextRunAt: next?.toISOString() ?? null };
    };
  }

  list(): ScheduleResponse[] {
    return this.schedules.list().map(this.nextRunAdder());
  }

  create(tapId: TapId, input: ScheduleInput): ScheduleResponse {
    this.requireChangeable(tapId);
    this.requireNoOverlap(tapId, input);
    return this.nextRunAdder()(this.schedules.create(tapId, input, this.clock.now()));
  }

  replace(tapId: TapId, id: ScheduleId, input: ScheduleInput): ScheduleResponse {
    this.requireChangeable(tapId);
    if (!this.schedules.find(tapId, id)) throw scheduleNotFound(tapId, id);
    this.requireNoOverlap(tapId, input, id);
    const updated = this.schedules.update(tapId, id, input, this.clock.now());
    if (!updated) throw scheduleNotFound(tapId, id);
    return this.nextRunAdder()(updated);
  }

  setEnabled(tapId: TapId, id: ScheduleId, enabled: boolean): ScheduleResponse {
    this.requireChangeable(tapId);
    const updated = this.schedules.update(tapId, id, { enabled }, this.clock.now());
    if (!updated) throw scheduleNotFound(tapId, id);
    return this.nextRunAdder()(updated);
  }

  delete(tapId: TapId, id: ScheduleId): void {
    this.requireChangeable(tapId);
    if (!this.schedules.delete(tapId, id)) throw scheduleNotFound(tapId, id);
  }

  /** Compares with enabled and disabled schedules, so enabling one never fails. */
  private requireNoOverlap(tapId: TapId, input: ScheduleInput, excludeId?: ScheduleId): void {
    const conflict = findOverlap(
      input,
      this.schedules.listByTap(tapId),
      excludeId === undefined ? {} : { excludeId },
    );
    if (conflict) throw scheduleOverlap(conflict);
  }
}
