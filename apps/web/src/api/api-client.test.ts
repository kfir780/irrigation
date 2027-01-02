import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { schedule } from '../testing/schedules.ts';
import { ApiClient, ApiError, REQUEST_TIMEOUT_MS } from './api-client.ts';

const commandId = '0b6f9d2e-3c1a-4f5b-9e8d-7a6b5c4d3e2f';
const fetchFn = vi.fn<typeof fetch>();
const api = new ApiClient(fetchFn);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  fetchFn.mockReset();
});

it('opens a tap for a duration', async () => {
  fetchFn.mockResolvedValue(Response.json({ commandId }, { status: 202 }));
  expect(await api.openTap(3, 600)).toBe(commandId);
  expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
    '/taps/3/open',
    expect.objectContaining({ method: 'POST', body: '{"durationSec":600}' }),
  );
});

it('closes a tap, without a body', async () => {
  fetchFn.mockResolvedValue(Response.json({ commandId }, { status: 202 }));
  expect(await api.closeTap(3)).toBe(commandId);
  const [path, init] = fetchFn.mock.calls[0] ?? [];
  expect(path).toBe('/taps/3/close');
  expect(init).toMatchObject({ method: 'POST' });
  expect(init).not.toHaveProperty('body');
  expect(init).not.toHaveProperty('headers');
});

it('turns the system off', async () => {
  fetchFn.mockResolvedValue(Response.json({ commandId }, { status: 202 }));
  expect(await api.setActive(false)).toBe(commandId);
  expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
    '/system',
    expect.objectContaining({ method: 'PUT', body: '{"active":false}' }),
  );
});

it('loads the taps and the schedules', async () => {
  fetchFn.mockResolvedValueOnce(Response.json([{ id: 1, name: 'דשא' }]));
  expect(await api.listTaps()).toEqual([{ id: 1, name: 'דשא' }]);
  fetchFn.mockResolvedValueOnce(Response.json([schedule()]));
  expect(await api.listSchedules()).toEqual([schedule()]);
  expect(fetchFn.mock.calls.map(([path]) => path)).toEqual(['/taps', '/schedules']);
});

it('renames a tap', async () => {
  fetchFn.mockResolvedValue(Response.json({ id: 3, name: 'ורדים' }));
  expect(await api.renameTap(3, 'ורדים')).toEqual({ id: 3, name: 'ורדים' });
  const [path, init] = fetchFn.mock.calls[0] ?? [];
  expect([path, init?.method, init?.body]).toEqual(['/taps/3', 'PATCH', '{"name":"ורדים"}']);
});

it('switches a schedule off', async () => {
  const saved = schedule({ id: 7, enabled: false, nextRunAt: null });
  fetchFn.mockResolvedValue(Response.json(saved));
  expect(await api.setScheduleEnabled(1, 7, false)).toEqual(saved);
  const [path, init] = fetchFn.mock.calls[0] ?? [];
  expect([path, init?.method, init?.body]).toEqual([
    '/taps/1/schedules/7',
    'PATCH',
    '{"enabled":false}',
  ]);
});

it('creates, replaces and deletes a schedule', async () => {
  const { days, startTime, durationSec, enabled } = schedule();
  const input = { days, startTime, durationSec, enabled };
  fetchFn.mockResolvedValueOnce(Response.json(schedule({ id: 7 }), { status: 201 }));
  expect(await api.createSchedule(1, input)).toEqual(schedule({ id: 7 }));
  fetchFn.mockResolvedValueOnce(Response.json(schedule({ id: 7 })));
  expect(await api.replaceSchedule(1, 7, input)).toEqual(schedule({ id: 7 }));
  fetchFn.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await api.deleteSchedule(1, 7);
  expect(fetchFn.mock.calls.map(([path, init]) => [init?.method, path, init?.body])).toEqual([
    ['POST', '/taps/1/schedules', JSON.stringify(input)],
    ['PUT', '/taps/1/schedules/7', JSON.stringify(input)],
    ['DELETE', '/taps/1/schedules/7', undefined],
  ]);
});

it('turns an error of the backend into an ApiError with its code', async () => {
  const body = { error: 'DEVICE_OFFLINE', message: 'The device is offline' };
  fetchFn.mockResolvedValue(Response.json(body, { status: 409 }));
  const error = await api.closeTap(3).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ code: 'DEVICE_OFFLINE', message: 'The device is offline' });
});

it.each([
  [
    'an answer that is not JSON',
    () => Promise.resolve(new Response('Bad gateway', { status: 502 })),
  ],
  ['an unknown error', () => Promise.resolve(Response.json({ error: 'NEW' }, { status: 409 }))],
  ['a success without a commandId', () => Promise.resolve(Response.json({}, { status: 202 }))],
  ['no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
])('fails on %s, and does not try again', async (_name, answer) => {
  fetchFn.mockImplementation(answer);
  const error = await api.openTap(1, 60).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(ApiError);
  expect(fetchFn).toHaveBeenCalledOnce();
});

it('drops a request that gets no answer, so that it cannot arrive much later', async () => {
  fetchFn.mockImplementation(
    (_path, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener('abort', () => {
          reject(signal.reason as Error);
        });
      }),
  );
  const result = api.openTap(1, 60).catch((reason: unknown) => reason);
  await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
  expect(fetchFn.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toMatchObject({ message: 'No answer to POST /taps/1/open' });
});

it('loads the newest history, and the days before a day', async () => {
  const history = { days: [], nextBefore: '2026-12-24' };
  fetchFn.mockImplementation(() => Promise.resolve(Response.json(history)));
  expect(await api.getHistory()).toEqual(history);
  await api.getHistory('2026-12-24');
  expect(fetchFn.mock.calls.map(([path]) => path)).toEqual([
    '/history',
    '/history?before=2026-12-24',
  ]);
});
