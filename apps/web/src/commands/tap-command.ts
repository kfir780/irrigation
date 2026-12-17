import type { CommandId, ErrorCode, RejectionReason, TapId } from '@irrigation/contract';

/** What the user asked a tap to do. */
export type TapRequest =
  | { readonly tapId: TapId; readonly action: 'open'; readonly durationSec: number }
  | { readonly tapId: TapId; readonly action: 'close' };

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

/** The latest command for one tap, until the tap does what was asked or the user hides a failure. */
export interface TapCommand {
  readonly action: TapRequest['action'];
  /** Tells an old command's late answer apart from the current command. */
  readonly attempt: number;
  /** Undefined until the backend accepts the command. */
  readonly commandId?: CommandId;
  /** Rejections that came before the commandId: one of them may be for this command. */
  readonly earlyRejections: readonly { commandId: CommandId; reason: RejectionReason }[];
  /** Undefined while we wait for the result. */
  readonly failure?: CommandFailure;
}
