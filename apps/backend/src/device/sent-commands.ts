import type { CommandId, TapCommand, TapId } from '@irrigation/contract';
import type { Clock } from '../clock.js';

interface SentCommand {
  readonly commandId: CommandId;
  readonly action: TapCommand['action'];
  readonly tapId: TapId;
  readonly sentAt: number;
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
    this.commands = this.commands.filter(({ sentAt }) => sentAt >= oldest);
  }

  add(commandId: CommandId, action: TapCommand['action'], tapId: TapId): void {
    this.dropExpired();
    this.commands.push({ commandId, action, tapId, sentAt: this.clock.now().getTime() });
  }

  /**
   * The device did this to the tap. Returns whether we asked for it. Commands arrive
   * in order (one topic), so the tap's earlier commands are answered too.
   */
  confirm(tapId: TapId, action: TapCommand['action']): boolean {
    this.dropExpired();
    const index = this.commands.findIndex((sent) => sent.tapId === tapId && sent.action === action);
    if (index === -1) return false;
    this.commands = this.commands.filter((sent, i) => sent.tapId !== tapId || i > index);
    return true;
  }

  /** The device rejected the command. Returns its tap, if we know the command. */
  reject(commandId: CommandId): TapId | undefined {
    this.dropExpired();
    const rejected = this.commands.find((sent) => sent.commandId === commandId);
    this.commands = this.commands.filter((sent) => sent !== rejected);
    return rejected?.tapId;
  }
}
