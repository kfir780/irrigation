import type { CommandId } from '@irrigation/contract';
import { ApiError, type ApiClient } from '../api/api-client.ts';
import type { LiveAction } from '../live/live-reducer.ts';
import type { CommandFailure, TapRequest } from './tap-command.ts';

/** How long the ESP32 has to report the change after the backend accepted the command. */
export const CONFIRM_TIMEOUT_MS = 15_000;

export type CommandApi = Pick<ApiClient, 'openTap' | 'closeTap'>;

/** Sends a command once and reports what happens to it. The result itself arrives through SSE. */
export class CommandSender {
  private attempts = 0;

  constructor(private readonly api: CommandApi) {}

  private post(request: TapRequest): Promise<CommandId> {
    return request.action === 'open'
      ? this.api.openTap(request.tapId, request.durationSec)
      : this.api.closeTap(request.tapId);
  }

  private describe(error: unknown): CommandFailure {
    if (error instanceof ApiError) return { kind: 'error', code: error.code };
    console.error('No usable answer to a command', error);
    return { kind: 'no-answer' };
  }

  async send(request: TapRequest, dispatch: (action: LiveAction) => void): Promise<void> {
    const { tapId, action } = request;
    const attempt = ++this.attempts;
    const fail = (failure: CommandFailure): void => {
      dispatch({ type: 'command-failed', tapId, attempt, failure });
    };

    dispatch({ type: 'command-sent', tapId, action, attempt });
    try {
      const commandId = await this.post(request);
      dispatch({ type: 'command-accepted', tapId, attempt, commandId });
      setTimeout(() => {
        fail({ kind: 'not-confirmed' });
      }, CONFIRM_TIMEOUT_MS);
    } catch (error) {
      fail(this.describe(error));
    }
  }
}
