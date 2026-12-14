import {
  commandAcceptedSchema,
  errorResponseSchema,
  MANUAL_MAX_DURATION_SEC,
  REPORT_TIMEOUT_SEC,
  tapCommandSchema,
  TOPICS,
} from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { EventRepository } from './repositories/events.js';
import { BOOT } from './testing/fake-transport.js';
import { buildTestApi } from './testing/test-api.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');

let now: Date;
let api: ReturnType<typeof buildTestApi>;
beforeEach(() => {
  now = NOW;
  api = buildTestApi({ now: () => now });
  api.system.setActive(true);
  reportTap1();
  api.transport.receive(TOPICS.status, { online: true });
});
afterEach(async () => {
  await api.app.close();
});

/** The device reports tap 1 open with this time left, or closed. */
function reportTap1(remainingSec?: number, retained = false): void {
  const tap = remainingSec === undefined ? { open: false } : { open: true, remainingSec };
  const taps = [
    { tapId: 1, ...tap },
    { tapId: 2, open: false },
  ];
  api.transport.receive(TOPICS.state, { ...BOOT, active: true, taps }, retained);
}

function logOpened(source: 'schedule' | 'manual'): void {
  new EventRepository(api.db).add({ tapId: 1, type: 'opened', source }, now);
}

function call(method: 'POST' | 'PUT', url: string, payload?: object) {
  return api.app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
}
const open = (durationSec: number, tapId = 1) =>
  call('POST', `/taps/${String(tapId)}/open`, { durationSec });
const close = (tapId = 1) => call('POST', `/taps/${String(tapId)}/close`);
const setActive = (active: boolean) => call('PUT', '/system', { active });

/** Expects 202 and returns the commandId. */
async function accepted(response: ReturnType<typeof call>): Promise<string> {
  const { statusCode, payload } = await response;
  expect(statusCode).toBe(202);
  return commandAcceptedSchema.parse(JSON.parse(payload)).commandId;
}

/** Expects this error, and that nothing was sent to the device. */
async function refused(response: ReturnType<typeof call>, statusCode: number, code: string) {
  const { statusCode: actual, payload } = await response;
  expect([actual, errorResponseSchema.parse(JSON.parse(payload)).error]).toEqual([
    statusCode,
    code,
  ]);
  expect(api.transport.published).toEqual([]);
}

describe('POST /taps/{id}/open', () => {
  it('sends the open and returns its commandId', async () => {
    const commandId = await accepted(open(600));
    const payload = { commandId, action: 'open', tapId: 1, durationSec: 600 };
    expect(api.transport.published).toEqual([{ spec: TOPICS.cmdTap, payload }]);
    expect(tapCommandSchema.parse(payload)).toEqual(payload);
  });

  it('opens a closed tap whose last run was from a schedule', async () => {
    logOpened('schedule');
    await accepted(open(600));
    expect(api.transport.published).toHaveLength(1);
  });

  it.each([0, 1.5, MANUAL_MAX_DURATION_SEC + 1])('returns 400 for %d seconds', async (seconds) => {
    await refused(open(seconds), 400, 'VALIDATION_ERROR');
  });

  it('returns 400 without a duration', async () => {
    await refused(call('POST', '/taps/1/open', {}), 400, 'VALIDATION_ERROR');
  });

  it('returns 404 for an unknown tap', async () => {
    await refused(open(600, 7), 404, 'UNKNOWN_TAP');
  });

  it('returns 409 while the system is inactive', async () => {
    api.system.setActive(false);
    await refused(open(600), 409, 'SYSTEM_INACTIVE');
  });

  it('returns 409 while the tap runs from a schedule', async () => {
    logOpened('manual');
    logOpened('schedule');
    reportTap1(300);
    await refused(open(600), 409, 'TAP_RUNNING_FROM_SCHEDULE');
  });

  describe('when the tap is already open manually', () => {
    beforeEach(() => {
      logOpened('schedule');
      logOpened('manual');
      reportTap1(600);
      now = new Date(NOW.getTime() + 100_000); // 500 seconds left
    });

    it.each([
      ['extends to a later end', 900, 900],
      ['keeps the time left instead of shortening it', 60, 500],
    ])('%s', async (_name, requested, sent) => {
      await accepted(open(requested));
      expect(api.transport.published).toMatchObject([{ payload: { durationSec: sent } }]);
    });

    it('returns 409 while the time left is unknown, since it might shorten it', async () => {
      reportTap1(600, true);
      await refused(open(60), 409, 'TAP_STATE_UNKNOWN');
    });

    it('returns DEVICE_OFFLINE if the device is also offline', async () => {
      reportTap1(600, true);
      api.transport.receive(TOPICS.status, { online: false });
      await refused(open(60), 409, 'DEVICE_OFFLINE');
    });
  });
});

describe('opens that the device has not answered yet', () => {
  const run = { scheduleId: 7, occurrenceDate: '2026-12-10' };
  const wait = (sec: number) => {
    now = new Date(now.getTime() + sec * 1000);
  };
  /** The durations of the opens sent so far. */
  const sent = () =>
    api.transport.published.flatMap(({ payload }) => {
      const { data } = tapCommandSchema.safeParse(payload);
      return data?.action === 'open' ? [data.durationSec] : [];
    });

  it('are not shortened by a second open', async () => {
    await accepted(open(600));
    wait(2);
    await accepted(open(60));
    await accepted(open(900));
    expect(sent()).toEqual([600, 598, 900]);
  });

  it('do not count for another tap', async () => {
    await accepted(open(600));
    await accepted(open(60, 2));
    expect(sent()).toEqual([600, 60]);
  });

  it('do not count after a close: the next open starts again', async () => {
    reportTap1(600);
    await accepted(close());
    await accepted(open(60));
    reportTap1(599); // Sent by the device before it got the close.
    await accepted(open(30));
    expect(sent()).toEqual([60, 60]);
  });

  it('do not count after they were rejected', async () => {
    const commandId = await accepted(open(600));
    api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
    await accepted(open(60));
    expect(sent()).toEqual([600, 60]);
  });

  it('do not count anymore once the tap was extended and closed again', async () => {
    reportTap1(300);
    await accepted(open(600));
    reportTap1(600);
    reportTap1(); // E.g. the device restarted.
    await accepted(open(60));
    expect(sent()).toEqual([600, 60]);
  });

  it('do not count anymore if they got no answer', async () => {
    await accepted(open(600));
    wait(31);
    await accepted(open(60));
    expect(sent()).toEqual([600, 60]);
  });

  it('refuse a manual open if they are from a schedule', async () => {
    api.gateway.sendOpen(1, 600, run);
    const { statusCode, payload } = await open(900);
    expect([statusCode, errorResponseSchema.parse(JSON.parse(payload)).error]).toEqual([
      409,
      'TAP_RUNNING_FROM_SCHEDULE',
    ]);
    expect(sent()).toEqual([600]);
  });

  it('allow a manual open after a schedule was closed', async () => {
    logOpened('schedule');
    reportTap1(600);
    await accepted(close());
    await accepted(open(60));
    expect(sent()).toEqual([60]);
  });
});

describe('POST /taps/{id}/close', () => {
  it('sends the close and returns its commandId', async () => {
    const commandId = await accepted(close());
    const payload = { commandId, action: 'close', tapId: 1 };
    expect(api.transport.published).toEqual([{ spec: TOPICS.cmdTap, payload }]);
    expect(tapCommandSchema.parse(payload)).toEqual(payload);
  });

  it('works during a scheduled run and while inactive', async () => {
    logOpened('schedule');
    reportTap1(300);
    await accepted(close());
    api.system.setActive(false);
    await accepted(close());
  });

  it('returns 404 for an unknown tap', async () => {
    await refused(close(7), 404, 'UNKNOWN_TAP');
  });
});

describe('PUT /system', () => {
  it.each([true, false])('saves active: %s and sends it, retained', async (active) => {
    api.system.setActive(!active);
    const commandId = await accepted(setActive(active));
    expect(api.system.isActive()).toBe(active);
    expect(api.transport.published).toEqual([
      { spec: TOPICS.cmdActive, payload: { commandId, active } },
    ]);
  });

  it('returns 400 for an invalid body', async () => {
    await refused(call('PUT', '/system', { active: 'yes' }), 400, 'VALIDATION_ERROR');
  });
});

describe('while the device cannot be reached', () => {
  const commands = [
    ['open', () => open(600)],
    ['close', () => close()],
    ['system', () => setActive(false)],
  ] as const;

  it.each(commands)('%s returns 409 when the device is offline', async (_name, send) => {
    api.transport.receive(TOPICS.status, { online: false });
    await refused(send(), 409, 'DEVICE_OFFLINE');
    expect(api.system.isActive()).toBe(true);
  });

  it.each(commands)('%s returns 409 when the broker is lost', async (_name, send) => {
    api.transport.handlers?.disconnected();
    await refused(send(), 409, 'DEVICE_OFFLINE');
  });

  it.each(commands)('%s returns 409 when sending fails', async (_name, send) => {
    api.transport.online = false;
    await refused(send(), 409, 'DEVICE_OFFLINE');
    expect(api.system.isActive()).toBe(true);
  });
});

// Its own API, built after the fake timers, so the liveness timers are fake too.
it('returns DEVICE_OFFLINE once the device went silent, though its retained status says online', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const silent = buildTestApi({ now: () => now });
  onTestFinished(async () => {
    await silent.app.close();
    vi.useRealTimers();
  });
  silent.system.setActive(true);
  silent.transport.receive(TOPICS.status, { online: true }, true);
  silent.transport.receive(TOPICS.state, { ...BOOT, active: true, taps: [] }, true);
  silent.transport.handlers?.connected(); // Asks for a report, which never comes.
  vi.advanceTimersByTime(REPORT_TIMEOUT_SEC * 1000);
  const response = await silent.app.inject({
    method: 'POST',
    url: '/taps/1/open',
    payload: { durationSec: 60 },
  });
  expect(response.statusCode).toBe(409);
  expect(errorResponseSchema.parse(response.json()).error).toBe('DEVICE_OFFLINE');
});
