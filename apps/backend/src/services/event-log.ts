import type { CommandId, TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';
import type { DeviceListener, RejectedCommand } from '../device/gateway.js';
import type { DeviceBoot, DeviceMirror, MirroredTap } from '../device/mirror.js';
import type { ScheduleRun, SentCommand, SentCommands } from '../device/sent-commands.js';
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
  ): Pick<Event, 'source'> & { reason?: string; commandId?: CommandId } {
    if (this.closedByBoot(opened, this.endsAt.get(tapId), boot)) {
      return { source: 'boot', reason: boot.resetReason };
    }
    const close = this.sent.confirm(tapId, 'close');
    if (close) return { source: 'manual', commandId: close.commandId };
    return { source: active === false ? 'system' : 'timeout' };
  }

  /** `open` is the command that the device answered, if any. */
  private addOpened(
    tapId: TapId,
    { bootId }: DeviceBoot,
    open: SentCommand | undefined,
    run?: ScheduleRun,
  ): void {
    const source = run ? 'schedule' : 'manual';
    this.events.add(
      { tapId, type: 'opened', source, ...run, bootId, commandId: open?.commandId },
      this.clock.now(),
    );
  }

  /** An occurrence has only one `opened` event, also if its open was sent twice. */
  private notLogged(run: ScheduleRun | undefined): ScheduleRun | undefined {
    if (!run || this.events.findHandled(run.scheduleId, run.occurrenceDate)) return undefined;
    return run;
  }

  /**
   * `last` is the tap's last saved event. A schedule that takes over a tap that is already
   * open also gets an `opened` event: from then on, the tap runs from that schedule.
   */
  private logOpen({ tapId, endsAt }: MirroredTap, last: Event | undefined, boot: DeviceBoot): void {
    if (last?.type !== 'opened') {
      const open = this.sent.confirm(tapId, 'open');
      this.addOpened(tapId, boot, open, this.notLogged(open?.run));
    }
    if (!endsAt) return;
    for (const open of this.sent.confirmOpenUntil(tapId, endsAt)) {
      const started = this.notLogged(open.run);
      if (started) this.addOpened(tapId, boot, open, started);
    }
  }

  stateReported(): void {
    const { active, taps, boot } = this.mirror.snapshot();
    if (!boot) return; // Not a fresh state.
    this.sent.dropSentBefore(boot);

    for (const tap of taps) {
      const { tapId, open, endsAt } = tap;
      if (!this.taps.find(tapId)) continue; // Events can only refer to a known tap.
      const last = this.events.findLastChange(tapId);
      if (open) this.logOpen(tap, last, boot);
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

  clockJumped(): void {
    this.endsAt.clear();
  }

  /** Without a tap it is not one of our recent commands, so there is nothing to tell. */
  commandRejected({ commandId, tapId, reason, run }: RejectedCommand): void {
    if (tapId === undefined) return;
    const source = run ? 'schedule' : 'manual';
    this.events.add(
      { tapId, type: 'rejected', source, ...run, reason, commandId },
      this.clock.now(),
    );
  }
}
