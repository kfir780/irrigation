import type { BootId, CommandId, ScheduleId, TapCommand, TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';

/** The schedule occurrence that an open belongs to (DESIGN.md §7). */
export interface ScheduleRun {
  readonly scheduleId: ScheduleId;
  readonly occurrenceDate: string;
}

/** To compare occurrences, e.g. in a Set. */
export function runKey({ scheduleId, occurrenceDate }: ScheduleRun): string {
  return `${String(scheduleId)} ${occurrenceDate}`;
}

export interface SentCommand {
  readonly commandId: CommandId;
  readonly action: TapCommand['action'];
  readonly tapId: TapId;
  readonly sentAt: Date;
  /** When an open ends. Undefined for a close. */
  readonly endsAt: Date | undefined;
  /** Undefined for a manual command. */
  readonly run: ScheduleRun | undefined;
  /** The device's boot when it was sent. Undefined if not known. */
  readonly bootId: BootId | undefined;
}

/** The device answers within a second. The rest is for a short loss of the broker. */
export const ANSWER_TIMEOUT_MS = 30_000;

/**
 * The open and close commands the device has not answered yet. Its reports do not say
 * which command caused them, so this is how we connect the two. Lost on a restart.
 */
export class SentCommands {
  private commands: SentCommand[] = []; // In the order they were sent.

  constructor(private readonly clock: Clock) {}

  private dropExpired(): void {
    const oldest = this.clock.now().getTime() - ANSWER_TIMEOUT_MS;
    this.commands = this.commands.filter(({ sentAt }) => sentAt.getTime() >= oldest);
  }

  add(command: TapCommand, bootId: BootId | undefined, run?: ScheduleRun): void {
    this.dropExpired();
    const { commandId, action, tapId } = command;
    const sentAt = this.clock.now();
    const endsAt =
      command.action === 'open'
        ? new Date(sentAt.getTime() + command.durationSec * 1000)
        : undefined;
    this.commands.push({ commandId, action, tapId, sentAt, endsAt, run, bootId });
  }

  /** The tap's unanswered commands, in the order they were sent. */
  list(tapId: TapId): SentCommand[] {
    this.dropExpired();
    return this.commands.filter((sent) => sent.tapId === tapId);
  }

  /**
   * The device opened or closed the tap. Returns the command that asked for it, if any.
   * Commands arrive in order (one topic), so the tap's earlier commands are answered too.
   */
  confirm(tapId: TapId, action: TapCommand['action']): SentCommand | undefined {
    const commands = this.list(tapId);
    const index = commands.findIndex((sent) => sent.action === action);
    if (index === -1) return undefined;
    const answered = commands.slice(0, index + 1);
    this.commands = this.commands.filter((sent) => !answered.includes(sent));
    return answered.at(-1);
  }

  /**
   * The device reported that the tap is open until `endsAt`. Returns the opens that this
   * answers, also if the tap was already open. An open after a close waits for that close.
   */
  confirmOpenUntil(tapId: TapId, endsAt: Date): SentCommand[] {
    const commands = this.list(tapId);
    const waiting = commands.findIndex((sent) => !sent.endsAt || sent.endsAt > endsAt);
    const answered = waiting === -1 ? commands : commands.slice(0, waiting);
    this.commands = this.commands.filter((sent) => !answered.includes(sent));
    return answered;
  }

  /**
   * The clock jumped. We know exactly when each command was sent and how far the clock
   * moved, so unlike the reported end times, these can be corrected.
   */
  clockJumped(jumpMs: number): void {
    const move = (time: Date) => new Date(time.getTime() + jumpMs);
    this.commands = this.commands.map((sent) => ({
      ...sent,
      sentAt: move(sent.sentAt),
      endsAt: sent.endsAt && move(sent.endsAt),
    }));
  }

  /**
   * The device lost what was sent before its boot and not answered. The boot time is only
   * exact to a second, so a command sent during this same boot is always kept.
   */
  dropSentBefore(boot: { readonly bootId: BootId; readonly at: Date }): void {
    this.commands = this.commands.filter(
      ({ bootId, sentAt }) => bootId === boot.bootId || sentAt >= boot.at,
    );
  }

  /** The device rejected the command. Returns it, if we know it. */
  reject(commandId: CommandId): SentCommand | undefined {
    this.dropExpired();
    const rejected = this.commands.find((sent) => sent.commandId === commandId);
    this.commands = this.commands.filter((sent) => sent !== rejected);
    return rejected;
  }
}
