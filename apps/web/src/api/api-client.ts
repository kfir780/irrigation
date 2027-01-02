import {
  commandAcceptedSchema,
  errorResponseSchema,
  HISTORY_URL,
  historySchema,
  SCHEDULES_URL,
  scheduleListSchema,
  scheduleResponseSchema,
  SYSTEM_URL,
  TAPS_URL,
  tapClosePath,
  tapListSchema,
  tapOpenPath,
  tapPath,
  tapSchedulePath,
  tapSchedulesPath,
  tapSchema,
  type CommandId,
  type ErrorCode,
  type History,
  type OpenTapBody,
  type ScheduleId,
  type ScheduleInput,
  type SchedulePatch,
  type ScheduleResponse,
  type SystemBody,
  type Tap,
  type TapId,
  type TapPatch,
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

  /** The JSON body of a successful response. Undefined if it has none (204). */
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
      if (response.status === 204) return undefined;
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

  async renameTap(tapId: TapId, name: string): Promise<Tap> {
    return tapSchema.parse(
      await this.request('PATCH', tapPath(tapId), { name } satisfies TapPatch),
    );
  }

  async createSchedule(tapId: TapId, input: ScheduleInput): Promise<ScheduleResponse> {
    return scheduleResponseSchema.parse(await this.request('POST', tapSchedulesPath(tapId), input));
  }

  async replaceSchedule(
    tapId: TapId,
    scheduleId: ScheduleId,
    input: ScheduleInput,
  ): Promise<ScheduleResponse> {
    return scheduleResponseSchema.parse(
      await this.request('PUT', tapSchedulePath(tapId, scheduleId), input),
    );
  }

  async deleteSchedule(tapId: TapId, scheduleId: ScheduleId): Promise<void> {
    await this.request('DELETE', tapSchedulePath(tapId, scheduleId));
  }

  async setScheduleEnabled(
    tapId: TapId,
    scheduleId: ScheduleId,
    enabled: boolean,
  ): Promise<ScheduleResponse> {
    const path = tapSchedulePath(tapId, scheduleId);
    return scheduleResponseSchema.parse(
      await this.request('PATCH', path, { enabled } satisfies SchedulePatch),
    );
  }

  /** The last days before this one (YYYY-MM-DD), by default up to today. */
  async getHistory(before?: string): Promise<History> {
    const query = before === undefined ? '' : `?${new URLSearchParams({ before }).toString()}`;
    return historySchema.parse(await this.request('GET', `${HISTORY_URL}${query}`));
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
