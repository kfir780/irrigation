import type { TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';
import type { DeviceListener, RejectedCommand } from '../device/gateway.js';
import type { DeviceMirror } from '../device/mirror.js';
import type { SentCommands } from '../device/sent-commands.js';
import type { Event, EventRepository } from '../repositories/events.js';
import type { SystemRepository } from '../repositories/system.js';
import type { TapRepository } from '../repositories/taps.js';

/** End times are whole seconds and messages take time, so "on time" is not exact. */
export const END_TOLERANCE_MS = 5_000;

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
    private readonly system: SystemRepository,
    private readonly events: EventRepository,
    private readonly mirror: DeviceMirror,
    private readonly sent: SentCommands,
    private readonly clock: Clock,
  ) {}

  private whatClosed(tapId: TapId): Event['source'] {
    if (this.sent.confirm(tapId, 'close')) return 'manual';
    // The saved mode, not the reported one: a new or erased device also reports inactive.
    if (!this.system.isActive()) return 'system';
    // Nobody closed it. Before its time, only a restart of the device does that.
    const endsAt = this.endsAt.get(tapId);
    const early =
      endsAt !== undefined && this.clock.now().getTime() < endsAt.getTime() - END_TOLERANCE_MS;
    return early ? 'boot' : 'timeout';
  }

  private logOpened(tapId: TapId): void {
    this.sent.confirm(tapId, 'open');
    this.events.add({ tapId, type: 'opened', source: 'manual' }, this.clock.now());
  }

  /** Belongs to the same schedule occurrence as the open, if there is one. */
  private logClosed(tapId: TapId, { scheduleId, occurrenceDate }: Event): void {
    const source = this.whatClosed(tapId);
    this.events.add(
      { tapId, type: 'closed', source, scheduleId, occurrenceDate },
      this.clock.now(),
    );
  }

  stateReported(): void {
    for (const { tapId, open, endsAt } of this.mirror.snapshot().taps) {
      if (!this.taps.find(tapId)) continue; // Events can only refer to a known tap.
      const last = this.events.findLastChange(tapId);
      if (open && last?.type !== 'opened') this.logOpened(tapId);
      if (!open && last?.type === 'opened') this.logClosed(tapId, last);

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
