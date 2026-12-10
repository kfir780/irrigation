import {
  errorResponseSchema,
  sseStateSchema,
  tapCommandSchema,
  TOPICS,
  type ErrorCode,
} from '@irrigation/contract';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { events } from './db/schema.js';
import { BOOT } from './testing/fake-transport.js';
import { buildTestApi } from './testing/test-api.js';

const HOUR = 3600;

/** The computer's clock, which can jump, and the real time since the start, which cannot. */
let now: Date;
let realMs: number;
let api: ReturnType<typeof buildTestApi>;
beforeEach(() => {
  now = new Date('2026-12-10T04:00:00.000Z');
  realMs = 0;
  api = buildTestApi({ now: () => now }, { monotonicMs: () => realMs });
  api.system.setActive(true);
  api.transport.receive(TOPICS.status, { online: true });
  report();
});
afterEach(async () => {
  await api.app.close();
});

const jump = (sec: number) => {
  now = new Date(now.getTime() + sec * 1000);
};
const wait = (sec: number) => {
  jump(sec);
  realMs += sec * 1000;
};

/** The device reports tap 1 open with this time left, or closed. */
function report(remainingSec?: number, boot = BOOT): void {
  const tap = remainingSec === undefined ? { open: false } : { open: true, remainingSec };
  api.transport.receive(TOPICS.state, { ...boot, active: true, taps: [{ tapId: 1, ...tap }] });
}

/** Returns the error code, or undefined if it was accepted. */
async function open(durationSec: number): Promise<ErrorCode | undefined> {
  const { statusCode, payload } = await api.app.inject({
    method: 'POST',
    url: '/taps/1/open',
    payload: { durationSec },
  });
  return statusCode === 202 ? undefined : errorResponseSchema.parse(JSON.parse(payload)).error;
}

/** The durations of the opens sent so far. */
const sent = () =>
  api.transport.published.flatMap(({ payload }) => {
    const { data } = tapCommandSchema.safeParse(payload);
    return data?.action === 'open' ? [data.durationSec] : [];
  });
const reportRequests = () =>
  api.transport.published.filter(({ spec }) => spec === TOPICS.cmdReport).length;
const history = () =>
  api.db
    .select()
    .from(events)
    .orderBy(asc(events.id))
    .all()
    .map(({ type, source }) => `${type} ${source}`);

describe.each([
  ['forward', HOUR],
  ['back', -HOUR],
])('when the clock jumps %s', (_name, jumpSec) => {
  it('an open does not shorten a run: it waits for the fresh report it asks for', async () => {
    report(600);
    jump(jumpSec);
    expect(await open(60)).toBe('TAP_STATE_UNKNOWN');
    expect(sent()).toEqual([]);
    expect(reportRequests()).toBe(1);

    report(600);
    expect(await open(60)).toBeUndefined();
    expect(sent()).toEqual([600]);
    expect(reportRequests()).toBe(1);
  });

  it('a closed tap can still be opened', async () => {
    jump(jumpSec);
    expect(await open(60)).toBeUndefined();
    expect(sent()).toEqual([60]);
  });

  it('an open that the device has not answered yet is not shortened', async () => {
    await open(600);
    wait(2);
    jump(jumpSec);
    await open(60);
    expect(sent()).toEqual([600, 598]);
  });

  it('an open without an answer still expires after 30 seconds', async () => {
    await open(600);
    jump(jumpSec);
    wait(31);
    await open(60);
    expect(sent()).toEqual([600, 60]);
  });

  it('a close is still logged as manual', async () => {
    await open(600);
    report(600);
    await api.app.inject({ method: 'POST', url: '/taps/1/close' });
    jump(jumpSec);
    report();
    expect(history()).toEqual(['opened manual', 'closed manual']);
  });

  it('a device restart is still logged as the reason of a close', async () => {
    await open(600);
    report(600);
    wait(60);
    jump(jumpSec);
    report(undefined, { bootId: '00000002', uptimeSec: 3, resetReason: 'BROWNOUT' });
    expect(history()).toEqual(['opened manual', 'closed boot']);
  });

  it('the browser gets no wrong end time', async () => {
    report(600);
    jump(jumpSec);
    const response = await api.app.inject({ url: '/events', payloadAsStream: true });
    const [chunk] = (await response.stream().take(1).toArray()) as Buffer[];
    const data = /data: (.+)/.exec(String(chunk))?.[1] ?? '';
    const [tap] = sseStateSchema.parse(JSON.parse(data)).taps;
    expect(tap).toMatchObject({ tapId: 1, open: true });
    expect(tap?.endsAt).toBeUndefined();
  });
});

it('time that just passes is not a jump', async () => {
  report(600);
  wait(100);
  expect(await open(60)).toBeUndefined();
  expect(sent()).toEqual([500]);
  expect(reportRequests()).toBe(0);
});
