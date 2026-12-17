import {
  commandAcceptedSchema,
  errorResponseSchema,
  SCHEDULES_URL,
  scheduleListSchema,
  SYSTEM_URL,
  TAPS_URL,
  tapClosePath,
  tapListSchema,
  tapOpenPath,
  type CommandId,
  type ErrorCode,
  type OpenTapBody,
  type ScheduleResponse,
  type SystemBody,
  type Tap,
  type TapId,
} from '@irrigation/contract';

/** After this long we stop waiting, and the browser drops the request if it was not sent yet. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** The backend answered with an error of the contract. Any other failure is a plain Error. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The backend's REST API (DESIGN.md §5). Never retries: a command
 * that is sent again later could water at a wrong time. */
export class ApiClient {
  constructor(private readonly fetchFn: typeof fetch) {}

  /** The JSON body of a successful response. */
  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      abort.abort(new Error(`No answer to ${method} ${path}`));
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchFn(path, {
        method,
        signal: abort.signal,
        ...(body !== undefined && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      const data: unknown = await response.json();
      if (response.ok) return data;
      const { error, message } = errorResponseSchema.parse(data);
      throw new ApiError(error, message);
    } finally {
      clearTimeout(timer);
    }
  }

  private async command(method: string, path: string, body?: unknown): Promise<CommandId> {
    return commandAcceptedSchema.parse(await this.request(method, path, body)).commandId;
  }

  async listTaps(): Promise<Tap[]> {
    return tapListSchema.parse(await this.request('GET', TAPS_URL));
  }

  /** The schedules of all taps. */
  async listSchedules(): Promise<ScheduleResponse[]> {
    return scheduleListSchema.parse(await this.request('GET', SCHEDULES_URL));
  }

  openTap(tapId: TapId, durationSec: number): Promise<CommandId> {
    return this.command('POST', tapOpenPath(tapId), { durationSec } satisfies OpenTapBody);
  }

  closeTap(tapId: TapId): Promise<CommandId> {
    return this.command('POST', tapClosePath(tapId));
  }

  setActive(active: boolean): Promise<CommandId> {
    return this.command('PUT', SYSTEM_URL, { active } satisfies SystemBody);
  }
}
