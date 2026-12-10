import { COMMAND_MAX_DURATION_SEC, type CommandId, type TapId } from '@irrigation/contract';
import type { ClockJumps } from '../clock-jumps.js';
import type { DeviceGateway } from '../device/gateway.js';
import type { DeviceMirror } from '../device/mirror.js';
import type { ScheduleRun } from '../device/sent-commands.js';
import type { EventRepository } from '../repositories/events.js';

export interface ExpectedTap {
  readonly open: boolean;
  /** For an open tap: undefined if the device has not reported its time left yet. */
  readonly endsAt: Date | undefined;
  readonly fromSchedule: boolean;
}

const CLOSED: ExpectedTap = { open: false, endsAt: undefined, fromSchedule: false };

/**
 * Opens taps for people and for schedules. An open replaces the time left on the device,
 * so every open goes through here, to never make a run shorter (DESIGN.md §2).
 */
export class TapOpener {
  constructor(
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly gateway: DeviceGateway,
    private readonly clockJumps: ClockJumps,
  ) {}

  private reported(tapId: TapId): ExpectedTap {
    const tap = this.mirror.snapshot().taps.find((reported) => reported.tapId === tapId);
    if (!tap?.open) return CLOSED;
    // The event log knows who opened the tap, also after a backend restart.
    const fromSchedule = this.events.findLastOpened(tapId)?.source === 'schedule';
    return { open: true, endsAt: tap.endsAt, fromSchedule };
  }

  private withUnanswered(tapId: TapId): ExpectedTap {
    return this.gateway.sent.list(tapId).reduce<ExpectedTap>((tap, { action, endsAt, run }) => {
      if (action === 'close') return CLOSED;
      return { open: true, endsAt, fromSchedule: tap.fromSchedule || run !== undefined };
    }, this.reported(tapId));
  }

  /** What the device reported, changed by the commands it has not answered yet. */
  expected(tapId: TapId): ExpectedTap {
    this.clockJumps.check();
    return this.withUnanswered(tapId);
  }

  /**
   * Opens the tap for this time, or for the time it already has left if that is longer.
   * Returns undefined if it was not sent: no broker, or the time left is not known.
   */
  open(tapId: TapId, durationSec: number, run?: ScheduleRun): CommandId | undefined {
    const now = this.clockJumps.check();
    const { open, endsAt } = this.withUnanswered(tapId);
    if (open && !endsAt) return undefined;
    const leftMs = endsAt ? endsAt.getTime() - now.getTime() : 0;
    const longest = Math.max(durationSec, Math.ceil(leftMs / 1000));
    return this.gateway.sendOpen(tapId, Math.min(longest, COMMAND_MAX_DURATION_SEC), run);
  }
}
