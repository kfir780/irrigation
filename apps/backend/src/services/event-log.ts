import type { TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';
import type { DeviceListener, RejectedCommand } from '../device/gateway.js';
import type { DeviceBoot, DeviceMirror } from '../device/mirror.js';
import type { SentCommands } from '../device/sent-commands.js';
import type { Event, EventRepository } from '../repositories/events.js';
import type { TapRepository } from '../repositories/taps.js';

/**
 * Writes the history (DESIGN.md §6) from what the device reports, not from what we
 * asked. A report is compared with the last saved event, so a tap that closed while the
 * backend was down is also logged.
 */
export class EventLog implements DeviceListener {
  /** When each open tap should close by itself. Kept while the broker is lost. */
  private readonly endsAt = new Map<TapId, Date>();

  constructor(
    private readonly taps: TapRepository,
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly sent: SentCommands,
    private readonly clock: Clock,
  ) {}

  /** The device restarted while the tap was open, unless its time was already up by then. */
  private closedByBoot(opened: Event, endsAt: Date | undefined, boot: DeviceBoot): boolean {
    if (opened.bootId === null || opened.bootId === boot.bootId) return false;
    return endsAt === undefined || boot.at < endsAt;
  }

  private whatClosed(
    tapId: TapId,
    opened: Event,
    active: boolean | undefined,
    boot: DeviceBoot,
  ): Pick<Event, 'source'> & { reason?: string } {
    if (this.closedByBoot(opened, this.endsAt.get(tapId), boot)) {
      return { source: 'boot', reason: boot.resetReason };
    }
    if (this.sent.confirm(tapId, 'close')) return { source: 'manual' };
    return { source: active === false ? 'system' : 'timeout' };
  }

  private logOpened(tapId: TapId, { bootId }: DeviceBoot): void {
    this.sent.confirm(tapId, 'open');
    this.events.add({ tapId, type: 'opened', source: 'manual', bootId }, this.clock.now());
  }

  stateReported(): void {
    const { active, taps, boot } = this.mirror.snapshot();
    if (!boot) return; // Not a fresh state.

    for (const { tapId, open, endsAt } of taps) {
      if (!this.taps.find(tapId)) continue; // Events can only refer to a known tap.
      const last = this.events.findLastChange(tapId);
      if (open && last?.type !== 'opened') this.logOpened(tapId, boot);
      if (!open && last?.type === 'opened') {
        // Belongs to the same schedule occurrence as the open, if there is one.
        const { scheduleId, occurrenceDate } = last;
        const cause = this.whatClosed(tapId, last, active, boot);
        this.events.add(
          { tapId, type: 'closed', ...cause, scheduleId, occurrenceDate },
          this.clock.now(),
        );
      }

      if (endsAt) this.endsAt.set(tapId, endsAt);
      else this.endsAt.delete(tapId);
    }
  }

  /** Without a tap it is not one of our recent commands, so there is nothing to tell. */
  commandRejected({ tapId, reason }: RejectedCommand): void {
    if (tapId === undefined) return;
    this.events.add({ tapId, type: 'rejected', source: 'manual', reason }, this.clock.now());
  }
}
