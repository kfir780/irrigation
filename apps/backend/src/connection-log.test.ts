import {
  DEVICE_SILENCE_TIMEOUT_SEC,
  REPORT_TIMEOUT_SEC,
  TOPICS,
  type ResetReason,
} from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { events } from './db/schema.js';
import { EventRepository } from './repositories/events.js';
import { OFFLINE_HOLD_MS, SEARCH_TIMEOUT_MS } from './services/connection-log.js';
import { buildTestApi } from './testing/test-api.js';

const START = new Date('2026-12-10T04:00:00.000Z');
const HOLD_SEC = OFFLINE_HOLD_MS / 1000;
const SEARCH_SEC = SEARCH_TIMEOUT_MS / 1000;

let synced: boolean;
let device: { bootId: string; bootedAt: number; resetReason: ResetReason };
let api: ReturnType<typeof buildTestApi>;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    now: START,
  });
  synced = true;
  device = { bootId: '00000001', bootedAt: START.getTime() - 3_600_000, resetReason: 'POWER_ON' };
  build();
});
afterEach(async () => {
  vi.useRealTimers();
  await api.app.close();
});

function build(): void {
  api = buildTestApi({ now: () => new Date() }, { isClockSynced: () => synced });
}

/** A new backend with the same saved events, but nothing else in memory. */
async function restartBackend(whileDown: () => void = () => undefined): Promise<void> {
  const saved = api.db.select().from(events).all();
  api.gateway.stop();
  await api.app.close();
  whileDown();
  build();
  if (saved.length > 0) api.db.insert(events).values(saved).run();
}

const wait = (sec: number) => {
  vi.advanceTimersByTime(sec * 1000);
};
/** Waits while the device keeps reporting, so it does not count as silent. */
function waitReporting(sec: number): void {
  for (let left = sec; left > 0; left -= 30) {
    wait(Math.min(left, 30));
    report();
  }
}

const connectBroker = () => api.transport.handlers?.connected();
const loseBroker = () => api.transport.handlers?.disconnected();
const status = (online: boolean, retained = false) => {
  api.transport.receive(TOPICS.status, { online }, retained);
};
function report(retained = false): void {
  const { bootId, bootedAt, resetReason } = device;
  const uptimeSec = Math.floor((Date.now() - bootedAt) / 1000);
  const state = { bootId, uptimeSec, resetReason, active: true, taps: [{ tapId: 1, open: false }] };
  api.transport.receive(TOPICS.state, state, retained);
}
/** What the ESP32 sends on every connect. */
function announce(): void {
  report();
  status(true);
}
function reboot(bootId: string, resetReason: ResetReason): void {
  device = { bootId, bootedAt: Date.now(), resetReason };
}

/** Seconds since the start of the test, for the times of events. */
const sec = (at: string) => (Date.parse(at) - START.getTime()) / 1000;
/** E.g. "offline CONNECTION_LOST @10": 10 seconds after the start of the test. */
const lines = (types = ['offline', 'online']) =>
  new EventRepository(api.db)
    .list()
    .filter(({ type }) => types.includes(type))
    .map(
      ({ type, reason, at }) => `${[type, reason].filter(Boolean).join(' ')} @${String(sec(at))}`,
    );

/** The device is online and watched. */
function start(): void {
  connectBroker();
  announce();
}

describe('the device goes offline', () => {
  beforeEach(start);

  it('saves nothing while it simply stays online', () => {
    waitReporting(600);
    expect(lines()).toEqual([]);
  });

  it('is saved after the wait, with the time it was noticed', () => {
    waitReporting(10);
    status(false);
    wait(HOLD_SEC - 0.001);
    expect(lines()).toEqual([]);
    wait(0.001);
    expect(lines()).toEqual(['offline CONNECTION_LOST @10']);
    expect(new EventRepository(api.db).findLastConnection()).toMatchObject({
      tapId: null,
      source: 'device',
      bootId: null,
    });
  });

  it('is saved when it comes back, with its boot', () => {
    status(false);
    wait(60);
    announce();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online @60']);
    expect(new EventRepository(api.db).findLastConnection()?.bootId).toBe('00000001');
  });

  it('is saved when it stops reporting, though its status stays online', () => {
    wait(DEVICE_SILENCE_TIMEOUT_SEC + HOLD_SEC);
    report();
    expect(lines()).toEqual(['offline SILENT @190', 'online @195']);
  });

  it('keeps the first reason and time if the Last Will follows the silence', () => {
    wait(DEVICE_SILENCE_TIMEOUT_SEC + 1);
    status(false);
    wait(HOLD_SEC);
    expect(lines()).toEqual(['offline SILENT @190']);
  });
});

describe('a fast reconnect', () => {
  beforeEach(start);

  it('is saved although the device is back before the wait is over, with the time it was first noticed', () => {
    waitReporting(10);
    status(false);
    wait(0.02);
    announce();
    expect(lines()).toEqual([]);
    wait(HOLD_SEC);
    expect(lines()).toEqual(['offline CONNECTION_LOST @10', 'online @10.02']);
  });

  it('is saved when offline and online arrive at the same moment', () => {
    status(false);
    announce();
    wait(HOLD_SEC);
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online @0']);
  });

  it('is saved each time, also twice within one wait', () => {
    status(false);
    announce();
    wait(2);
    status(false);
    wait(1);
    announce();
    wait(HOLD_SEC);
    expect(lines()).toEqual([
      'offline CONNECTION_LOST @0',
      'online @0',
      'offline CONNECTION_LOST @2',
      'online @3',
    ]);
  });
});

describe('offline twice in a row is one period', () => {
  beforeEach(start);

  it.each([
    ['within the wait', 1],
    ['after the first was saved', 60],
  ])('when the second comes %s', (_name, gap) => {
    status(false);
    wait(gap);
    status(false);
    wait(60);
    announce();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', `online @${String(gap + 60)}`]);
  });

  it('when a fresh state arrives between them, but no online', () => {
    status(false);
    wait(20);
    report();
    wait(1);
    status(false);
    wait(20);
    announce();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online @41']);
  });

  it('when the backend restarts between them', async () => {
    status(false);
    wait(60);
    await restartBackend();
    status(false, true); // What the broker stored.
    connectBroker();
    status(false);
    wait(SEARCH_SEC + 10);
    announce();
    // We were watching when it came back, so its time is exact.
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online @160']);
  });

  it('does not end before a fresh state arrives', () => {
    status(false);
    wait(10);
    status(true);
    expect(lines()).toEqual(['offline CONNECTION_LOST @0']);
    wait(1);
    report();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online @11']);
  });
});

describe('Mosquitto is lost', () => {
  beforeEach(start);

  it('saves nothing, also when it sends the Last Will while it stops', () => {
    status(false);
    wait(HOLD_SEC - 1);
    loseBroker();
    wait(600);
    connectBroker();
    wait(30);
    announce();
    waitReporting(120);
    expect(lines()).toEqual([]);
  });

  it('cancels the wait of a fast reconnect too', () => {
    status(false);
    announce();
    wait(1);
    loseBroker();
    wait(600);
    expect(lines()).toEqual([]);
  });

  it('gives the device time to reconnect, longer than the answer to a report', () => {
    loseBroker();
    wait(5);
    status(true, true);
    connectBroker();
    wait(REPORT_TIMEOUT_SEC + 30);
    expect(lines()).toEqual([]);
    announce();
    waitReporting(SEARCH_SEC);
    expect(lines()).toEqual([]);
  });

  it('saves the device as not found if it stays away', () => {
    loseBroker();
    connectBroker();
    wait(SEARCH_SEC - 1);
    expect(lines()).toEqual([]);
    wait(1);
    expect(lines()).toEqual(['offline NOT_FOUND @90']);
    wait(10);
    announce();
    expect(lines()).toEqual(['offline NOT_FOUND @90', 'online @100']);
  });

  it('starts the search again on every connect', () => {
    loseBroker();
    connectBroker();
    wait(SEARCH_SEC - 1);
    loseBroker();
    connectBroker();
    wait(SEARCH_SEC - 1);
    expect(lines()).toEqual([]);
  });

  it('does not know when an offline device came back meanwhile', () => {
    status(false);
    wait(10);
    loseBroker();
    wait(300);
    connectBroker();
    announce();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online NOT_WATCHED @310']);
  });
});

describe('the backend restarts', () => {
  beforeEach(start);

  it('saves nothing if the device stayed online', async () => {
    await restartBackend(() => {
      wait(300);
    });
    status(true, true);
    report(true);
    connectBroker();
    announce();
    waitReporting(120);
    expect(lines()).toEqual([]);
  });

  it('does not take stored messages as proof that the device is back', async () => {
    status(false);
    wait(10);
    await restartBackend();
    status(true, true);
    report(true);
    connectBroker();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0']);
    wait(1);
    announce();
    expect(lines()).toEqual(['offline CONNECTION_LOST @0', 'online NOT_WATCHED @11']);
  });
});

describe('a restart of the device', () => {
  const restarts = () =>
    new EventRepository(api.db).list().filter(({ type }) => type === 'restarted');
  beforeEach(start);

  it('saves the first boot it ever sees, with the time of the boot', () => {
    expect(restarts()).toMatchObject([
      {
        tapId: null,
        source: 'device',
        bootId: '00000001',
        reason: 'POWER_ON',
        at: '2026-12-10T03:00:00.000Z',
      },
    ]);
  });

  it('is saved with all taps closed, once, and its drop has the new boot', () => {
    wait(30);
    reboot('00000002', 'BROWNOUT');
    wait(4);
    status(false);
    announce();
    waitReporting(120);
    expect(lines(['offline', 'online', 'restarted'])).toEqual([
      'restarted POWER_ON @-3600',
      'restarted BROWNOUT @30',
      'offline CONNECTION_LOST @34',
      'online @34',
    ]);
    expect(new EventRepository(api.db).findLastConnection()?.bootId).toBe('00000002');
  });

  it('is found after a backend restart, and the same boot is not saved again', async () => {
    await restartBackend();
    start();
    expect(restarts()).toHaveLength(1);
    await restartBackend(() => {
      wait(100);
      reboot('00000002', 'WATCHDOG');
      wait(100);
    });
    start();
    expect(restarts().map(({ reason, at }) => [reason, sec(at)])).toEqual([
      ['POWER_ON', -3600],
      ['WATCHDOG', 100],
    ]);
  });
});

it('saves nothing until the clock is synced, and then searches again', async () => {
  synced = false;
  await api.app.close();
  build();
  start();
  status(false);
  wait(SEARCH_SEC * 2);
  expect(new EventRepository(api.db).list()).toEqual([]);

  synced = true;
  wait(5); // The clock is checked every 5 s.
  wait(SEARCH_SEC);
  expect(lines()).toEqual(['offline NOT_FOUND @275']);
});

it('keeps running when saving fails', () => {
  start();
  status(false);
  vi.spyOn(EventRepository.prototype, 'add').mockImplementation(() => {
    throw new Error('disk full');
  });
  expect(() => {
    wait(HOLD_SEC);
  }).not.toThrow();
  vi.restoreAllMocks();
  wait(10);
  status(false);
  announce();
  wait(1);
  status(false);
  wait(HOLD_SEC);
  expect(lines()).toEqual(['offline CONNECTION_LOST @16']);
});

it('saves nothing after it was stopped', async () => {
  start();
  status(false);
  await restartBackend(() => {
    wait(60);
  });
  expect(lines()).toEqual([]);
});
