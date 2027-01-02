import type { CommandId, ErrorCode, RejectionReason, TapId } from '@irrigation/contract';

/** The whole system (on or off), next to the single taps. */
export const SYSTEM = 'system';

export type CommandTarget = TapId | typeof SYSTEM;

/** What the user asked for. */
export type CommandRequest =
  | { readonly target: TapId; readonly action: 'open'; readonly durationSec: number }
  | { readonly target: TapId; readonly action: 'close' }
  | { readonly target: typeof SYSTEM; readonly action: 'activate' | 'deactivate' };

export type CommandAction = CommandRequest['action'];

/** Why a command did not work. */
export type CommandFailure =
  /** The backend refused it. */
  | { readonly kind: 'error'; readonly code: ErrorCode }
  /** The ESP32 refused it. */
  | { readonly kind: 'rejected'; readonly reason: RejectionReason }
  /** The backend did not answer, so we do not know if it received the command. */
  | { readonly kind: 'no-answer' }
  /** The command was sent, but the ESP32 did not report the change in time. */
  | { readonly kind: 'not-confirmed' };

/** The latest command for one target, until it does what was asked or the user hides a failure. */
export interface Command {
  readonly action: CommandAction;
  /** Tells an old command's late answer apart from the current command. */
  readonly attempt: number;
  /** Undefined until the backend accepts the command. */
  readonly commandId?: CommandId;
  /** Rejections that came before the commandId: one of them may be for this command. */
  readonly earlyRejections: readonly { commandId: CommandId; reason: RejectionReason }[];
  /**
   * It may have failed, but the connection is lost, so we may have missed that it worked. The
   * next state decides.
   */
  readonly unsureFailure?: CommandFailure;
  /** Undefined while we wait for the result. */
  readonly failure?: CommandFailure;
}
