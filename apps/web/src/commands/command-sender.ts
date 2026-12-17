import type { CommandId } from '@irrigation/contract';
import { ApiError, type ApiClient } from '../api/api-client.ts';
import type { LiveAction } from '../live/live-reducer.ts';
import type { CommandFailure, CommandRequest } from './command.ts';

/** How long the ESP32 has to report the change after the backend accepted the command. */
export const CONFIRM_TIMEOUT_MS = 15_000;

export type CommandApi = Pick<ApiClient, 'openTap' | 'closeTap' | 'setActive'>;

/** Sends a command once and reports what happens to it. The result itself arrives through SSE. */
export class CommandSender {
  private attempts = 0;

  constructor(private readonly api: CommandApi) {}

  private request(request: CommandRequest): Promise<CommandId> {
    switch (request.action) {
      case 'open':
        return this.api.openTap(request.target, request.durationSec);
      case 'close':
        return this.api.closeTap(request.target);
      case 'activate':
      case 'deactivate':
        return this.api.setActive(request.action === 'activate');
    }
  }

  private describe(error: unknown): CommandFailure {
    if (error instanceof ApiError) return { kind: 'error', code: error.code };
    console.error('No usable answer to a command', error);
    return { kind: 'no-answer' };
  }

  async send(request: CommandRequest, dispatch: (action: LiveAction) => void): Promise<void> {
    const { target, action } = request;
    const attempt = ++this.attempts;
    const fail = (failure: CommandFailure): void => {
      dispatch({ type: 'command-failed', target, attempt, failure });
    };

    dispatch({ type: 'command-sent', target, action, attempt });
    try {
      const commandId = await this.request(request);
      dispatch({ type: 'command-accepted', target, attempt, commandId });
      setTimeout(() => {
        fail({ kind: 'not-confirmed' });
      }, CONFIRM_TIMEOUT_MS);
    } catch (error) {
      fail(this.describe(error));
    }
  }
}
