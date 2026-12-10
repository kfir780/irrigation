import {
  errorResponseSchema,
  SCHEDULE_MAX_DURATION_SEC,
  scheduleListSchema,
  scheduleOverlapErrorSchema,
  scheduleResponseSchema,
  TAP_NAME_MAX_LENGTH,
  TOPICS,
  type ScheduleResponse,
  type ScheduleInput,
} from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from './app.js';
import { CLOCK_CHECK_INTERVAL_MS } from './clock-sync.js';
import { ScheduleRepository } from './repositories/schedules.js';
import { buildTestApi } from './testing/test-api.js';

const T1 = '2026-12-09T04:00:00.000Z';
const T2 = '2026-12-09T05:30:00.000Z';
/** T1 is Wednesday at 06:00 local time, so the next run is on Sunday. */
const NEXT_RUN = '2026-12-13T04:00:00.000Z';

const input: ScheduleInput = {
  days: ['SUN', 'WED'],
  startTime: '06:00',
  durationSec: 1200,
  enabled: true,
};

let now: string;
let app: App;
beforeEach(() => {
  now = T1;
  app = buildTestApi({ now: () => new Date(now) }).app;
});
afterEach(async () => {
  await app.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function call(method: Method, url: string, payload?: object) {
  return app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
}

async function expectError(
  response: ReturnType<typeof call>,
  statusCode: number,
  code: string,
): Promise<void> {
  const { statusCode: actual, payload } = await response;
  const body = errorResponseSchema.parse(JSON.parse(payload));
  expect([actual, body.error]).toEqual([statusCode, code]);
}

async function create(
  tapId: number,
  changes: Partial<ScheduleInput> = {},
): Promise<ScheduleResponse> {
  const response = await call('POST', `/taps/${String(tapId)}/schedules`, { ...input, ...changes });
  expect(response.statusCode).toBe(201);
  return scheduleResponseSchema.parse(response.json());
}

async function listSchedules(): Promise<ScheduleResponse[]> {
  const response = await call('GET', '/schedules');
  expect(response.statusCode).toBe(200);
  return scheduleListSchema.parse(response.json());
}

const urlOf = (schedule: ScheduleResponse, tapId = schedule.tapId) =>
  `/taps/${String(tapId)}/schedules/${String(schedule.id)}`;

describe('GET /taps', () => {
  it('returns the 6 taps', async () => {
    const response = await call('GET', '/taps');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(
      [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `Tap ${String(id)}` })),
    );
  });
});

describe('PATCH /taps/{id}', () => {
  it('renames the tap, trimming the name', async () => {
    const response = await call('PATCH', '/taps/3', { name: '  Lawn ' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: 3, name: 'Lawn' });
    expect((await call('GET', '/taps')).json()).toContainEqual({ id: 3, name: 'Lawn' });
  });

  it('returns 400 for an invalid name or id', async () => {
    const tooLong = 'x'.repeat(TAP_NAME_MAX_LENGTH + 1);
    await expectError(call('PATCH', '/taps/3', { name: '   ' }), 400, 'VALIDATION_ERROR');
    await expectError(call('PATCH', '/taps/3', { name: tooLong }), 400, 'VALIDATION_ERROR');
    await expectError(call('PATCH', '/taps/abc', { name: 'Lawn' }), 400, 'VALIDATION_ERROR');
  });

  it('returns 404 UNKNOWN_TAP for a tap that does not exist', async () => {
    await expectError(call('PATCH', '/taps/7', { name: 'Lawn' }), 404, 'UNKNOWN_TAP');
  });
});

describe('POST /taps/{id}/schedules', () => {
  it('creates a schedule, stamped with the clock', async () => {
    const created = await create(2);
    expect(created).toEqual({
      id: created.id,
      tapId: 2,
      ...input,
      createdAt: T1,
      updatedAt: T1,
      nextRunAt: NEXT_RUN,
    });
    expect(await listSchedules()).toEqual([created]);
  });

  it.each([
    ['no days', { days: [] }],
    ['a bad start time', { startTime: '24:00' }],
    ['a duration over the max', { durationSec: SCHEDULE_MAX_DURATION_SEC + 60 }],
    ['a duration that is not whole minutes', { durationSec: 90 }],
    ['a missing enabled', { enabled: undefined }],
  ])('returns 400 for %s', async (_name, changes) => {
    const response = call('POST', '/taps/1/schedules', { ...input, ...changes });
    await expectError(response, 400, 'VALIDATION_ERROR');
    expect(await listSchedules()).toEqual([]);
  });

  it('returns 409 with the schedule it collides with', async () => {
    const existing = await create(1);
    const response = await call('POST', '/taps/1/schedules', { ...input, startTime: '06:10' });
    expect(response.statusCode).toBe(409);
    expect(scheduleOverlapErrorSchema.parse(response.json()).details).toEqual({
      conflictsWith: {
        id: existing.id,
        days: existing.days,
        startTime: existing.startTime,
        durationSec: existing.durationSec,
      },
    });
    expect(await listSchedules()).toEqual([existing]);
  });

  it('also collides with a disabled schedule, and when the new one is disabled', async () => {
    await create(1, { enabled: false });
    const response = call('POST', '/taps/1/schedules', { ...input, enabled: false });
    await expectError(response, 409, 'SCHEDULE_OVERLAP');
  });

  it('detects an overlap from Saturday night into Sunday', async () => {
    await create(1, { days: ['SAT'], startTime: '23:50' });
    const sunday = { ...input, days: ['SUN'], startTime: '00:05' };
    await expectError(call('POST', '/taps/1/schedules', sunday), 409, 'SCHEDULE_OVERLAP');
  });

  it('allows back-to-back schedules, and the same time on another tap', async () => {
    await create(1);
    await create(1, { startTime: '06:20' });
    await create(2);
    expect(await listSchedules()).toHaveLength(3);
  });
});

describe('PUT /taps/{id}/schedules/{sid}', () => {
  it('replaces the schedule, which may overlap its own old time', async () => {
    const created = await create(1);
    now = T2;
    const next = { ...input, startTime: '06:10', enabled: false };
    const response = await call('PUT', urlOf(created), next);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ...created, ...next, updatedAt: T2, nextRunAt: null });
    expect(await listSchedules()).toEqual([response.json()]);
  });

  it('returns 409 and changes nothing when it overlaps another schedule', async () => {
    const first = await create(1);
    const second = await create(1, { startTime: '08:00' });
    await expectError(call('PUT', urlOf(second), input), 409, 'SCHEDULE_OVERLAP');
    expect(await listSchedules()).toEqual([first, second]);
  });

  it('returns 400 for an incomplete body', async () => {
    const created = await create(1);
    await expectError(call('PUT', urlOf(created), { enabled: true }), 400, 'VALIDATION_ERROR');
  });
});

describe('PATCH /taps/{id}/schedules/{sid}', () => {
  it('disables and enables the schedule without changing the rest', async () => {
    const created = await create(1);
    now = T2;
    const disabled = await call('PATCH', urlOf(created), { enabled: false });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toEqual({
      ...created,
      enabled: false,
      updatedAt: T2,
      nextRunAt: null,
    });
    const enabled = await call('PATCH', urlOf(created), { enabled: true });
    expect(enabled.json()).toEqual({ ...created, updatedAt: T2 });
  });

  it('returns 400 without enabled', async () => {
    const created = await create(1);
    await expectError(call('PATCH', urlOf(created), {}), 400, 'VALIDATION_ERROR');
  });
});

describe('DELETE /taps/{id}/schedules/{sid}', () => {
  it('deletes the schedule, which frees its time', async () => {
    const created = await create(1);
    const response = await call('DELETE', urlOf(created));
    expect(response.statusCode).toBe(204);
    expect(response.payload).toBe('');
    expect(await listSchedules()).toEqual([]);
    await create(1);
  });
});

describe('schedule routes check the tap and the schedule', () => {
  const requests: [Method, object | undefined][] = [
    ['PUT', input],
    ['PATCH', { enabled: false }],
    ['DELETE', undefined],
  ];

  it.each(requests)('%s: 404 for a missing schedule or another tap', async (method, body) => {
    const created = await create(1);
    await expectError(call(method, '/taps/1/schedules/99', body), 404, 'SCHEDULE_NOT_FOUND');
    await expectError(call(method, urlOf(created, 2), body), 404, 'SCHEDULE_NOT_FOUND');
    expect(await listSchedules()).toEqual([created]);
  });

  it.each([...requests, ['POST', input] as [Method, object]])(
    '%s: 404 UNKNOWN_TAP for a tap that does not exist',
    async (method, body) => {
      const url = method === 'POST' ? '/taps/7/schedules' : '/taps/7/schedules/1';
      await expectError(call(method, url, body), 404, 'UNKNOWN_TAP');
    },
  );
});

describe('while the clock is not synced', () => {
  let synced: boolean;
  let api: ReturnType<typeof buildTestApi>;
  let schedule: ScheduleResponse;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await app.close();
    synced = false;
    api = buildTestApi({ now: () => new Date(now) }, { isClockSynced: () => synced });
    app = api.app;
    schedule = {
      ...new ScheduleRepository(api.db).create(1, input, new Date(T1)),
      nextRunAt: null, // Not known without the right time.
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const sync = () => {
    synced = true;
    vi.advanceTimersByTime(CLOCK_CHECK_INTERVAL_MS);
  };

  it.each<[Method, (url: string) => string, object?]>([
    ['POST', () => '/taps/2/schedules', input],
    ['PUT', (url) => url, { ...input, startTime: '18:00' }],
    ['PATCH', (url) => url, { enabled: false }],
    ['DELETE', (url) => url],
  ])('%s of a schedule returns 409 and changes nothing', async (method, url, body) => {
    await expectError(call(method, url(urlOf(schedule)), body), 409, 'CLOCK_NOT_SYNCED');
    expect(await listSchedules()).toEqual([schedule]);
  });

  it('still returns 404 for an unknown tap', async () => {
    await expectError(call('POST', '/taps/7/schedules', input), 404, 'UNKNOWN_TAP');
  });

  it('taps can still be opened, closed and renamed, and the system turned on', async () => {
    api.transport.receive(TOPICS.status, { online: true });
    const statusOf = async (response: ReturnType<typeof call>) => (await response).statusCode;
    expect(await statusOf(call('PUT', '/system', { active: true }))).toBe(202);
    expect(await statusOf(call('POST', '/taps/1/open', { durationSec: 60 }))).toBe(202);
    expect(await statusOf(call('POST', '/taps/1/close'))).toBe(202);
    expect(await statusOf(call('PATCH', '/taps/1', { name: 'Roses' }))).toBe(200);
  });

  it('schedules can be changed again after the sync', async () => {
    sync();
    now = T2;
    const response = await call('PATCH', urlOf(schedule), { enabled: false });
    expect(scheduleResponseSchema.parse(response.json())).toMatchObject({
      enabled: false,
      updatedAt: T2,
    });
  });
});
