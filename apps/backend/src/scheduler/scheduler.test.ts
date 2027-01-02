import {
  DAYS,
  scheduleListSchema,
  tapCommandSchema,
  TOPICS,
  type ScheduleInput,
  type TapId,
} from '@irrigation/contract';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { events, schedules as scheduleTable } from '../db/schema.js';
import { EventRepository } from '../repositories/events.js';
import { ScheduleRepository } from '../repositories/schedules.js';
import { BOOT } from '../testing/fake-transport.js';
import { buildTestApi } from '../testing/test-api.js';
import { TICK_INTERVAL_MS } from './scheduler.js';

/** Thursday. The schedules in these tests run every day from 06:00 to 06:20. */
const BEFORE = '2026-12-10T05:50:00+02:00';
const LONG_AGO = new Date('2026-12-01T12:00:00+02:00');
const input: ScheduleInput = {
  days: [...DAYS],
  startTime: '06:00',
  durationSec: 1200,
  enabled: true,
};

let now: Date;
let realMs: number;
let synced: boolean;
let api: ReturnType<typeof buildTestApi>;
let schedules: ScheduleRepository;
beforeEach(() => {
  now = new Date(BEFORE);
  realMs = 0;
  synced = true;
  build();
});
afterEach(async () => {
  vi.useRealTimers();
  await api.app.close();
});

function build(): void {
  api = buildTestApi(
    { now: () => now },
    { isClockSynced: () => synced, monotonicMs: () => realMs },
  );
  api.system.setActive(true);
  schedules = new ScheduleRepository(api.db);
}

/** A new backend with the same saved schedules and events, but nothing else in memory. */
async function restartBackend(): Promise<void> {
  const savedSchedules = api.db.select().from(scheduleTable).all();
  const savedEvents = api.db.select().from(events).all();
  await api.app.close();
  build();
  api.db.insert(scheduleTable).values(savedSchedules).run();
  api.db.insert(events).values(savedEvents).run();
}

/** Moves the time to this local time on December 10, or to a full local time. */
function goTo(time: string): void {
  const next = new Date(time.includes('T') ? time : `2026-12-10T${time}+02:00`);
  realMs += next.getTime() - now.getTime();
  now = next;
}
function tickAt(time: string): void {
  goTo(time);
  api.scheduler.tick();
}

/** Saved before the window of December 9, which counts as handled. */
function addSchedule(changes: Partial<ScheduleInput> = {}, tapId = 1, at = LONG_AGO) {
  const schedule = schedules.create(tapId, { ...input, ...changes }, at);
  const log = new EventRepository(api.db);
  for (let day = 1; day < 10; day++) {
    const occurrenceDate = `2026-12-${String(day).padStart(2, '0')}`;
    log.add(
      { tapId, type: 'skipped', source: 'system', scheduleId: schedule.id, occurrenceDate },
      at,
    );
  }
  return schedule;
}

const setOnline = (online: boolean) => {
  api.transport.receive(TOPICS.status, { online });
};
/** The device reports these taps open, with their seconds left, and the others closed. */
function report(left: Record<number, number> = {}, { boot = BOOT, active = true } = {}): void {
  const taps = [1, 2].map((tapId) =>
    left[tapId] === undefined
      ? { tapId, open: false }
      : { tapId, open: true, remainingSec: left[tapId] },
  );
  api.transport.receive(TOPICS.state, { ...boot, active, taps });
}
function connectDevice(): void {
  report();
  setOnline(true);
}

/** The opens sent so far, as [tapId, durationSec]. */
const opens = (): [TapId, number][] =>
  api.transport.published.flatMap(({ payload }) => {
    const { data } = tapCommandSchema.safeParse(payload);
    return data?.action === 'open' ? [[data.tapId, data.durationSec]] : [];
  });
const lastCommandId = () =>
  tapCommandSchema.parse(api.transport.published.at(-1)?.payload).commandId;

/** The history without the rows of addSchedule, e.g. "1 opened schedule 2026-12-10". */
const history = () =>
  api.db
    .select()
    .from(events)
    .orderBy(asc(events.id))
    .all()
    .filter(({ type, source }) => !(type === 'skipped' && source === 'system'))
    .map(({ tapId, type, source, occurrenceDate, reason }) =>
      [tapId, type, source, occurrenceDate, reason].filter((part) => part !== null).join(' '),
    );

/** When the skipped runs should have started, without the rows of addSchedule. */
const skippedStarts = () =>
  new EventRepository(api.db)
    .list()
    .filter(({ type, source }) => type === 'skipped' && source !== 'system')
    .map(({ scheduledAt }) => scheduledAt);

describe('the planned start of a skipped run', () => {
  const START = '2026-12-10T04:00:00.000Z'; // 06:00 at home.

  it('is saved when the system is inactive', () => {
    addSchedule();
    api.system.setActive(false);
    tickAt('06:00:10');
    expect(skippedStarts()).toEqual([START]);
  });

  it('is saved when the device was offline for the whole window', () => {
    addSchedule();
    tickAt('06:00:00');
    tickAt('06:20:15');
    expect(skippedStarts()).toEqual([START]);
  });

  it('is saved when the device restarts before it confirms the open', () => {
    addSchedule();
    connectDevice();
    tickAt('06:00:00');
    goTo('06:00:10');
    report({}, { boot: { bootId: '00000002', uptimeSec: 3, resetReason: 'BROWNOUT' } });
    tickAt('06:00:45');
    expect(history()).toEqual(['1 skipped boot 2026-12-10 BROWNOUT']);
    expect(skippedStarts()).toEqual([START]);
  });

  it('is the time of the run, not of the log, when the backend was down for days', () => {
    addSchedule();
    tickAt('2026-12-12T12:00:00+02:00');
    expect(skippedStarts()).toEqual([
      START,
      '2026-12-11T04:00:00.000Z',
      '2026-12-12T04:00:00.000Z',
    ]);
  });

  it('keeps the old time after the schedule is moved', () => {
    const { id } = addSchedule();
    tickAt('06:20:15');
    schedules.update(1, id, { startTime: '09:00' }, now);
    expect(skippedStarts()).toEqual([START]);
  });

  it('is not set on other events', () => {
    addSchedule();
    connectDevice();
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:20:00');
    report();
    const others = new EventRepository(api.db).list().filter(({ type }) => type !== 'skipped');
    expect(others.map(({ type, scheduledAt }) => [type, scheduledAt])).toEqual([
      ['opened', null],
      ['closed', null],
    ]);
  });
});

describe('a normal run', () => {
  beforeEach(() => {
    addSchedule();
    connectDevice();
  });

  it('opens the tap once, for the window, and is logged when the device confirms it', () => {
    tickAt('05:59:59');
    expect(opens()).toEqual([]);
    tickAt('06:00:00');
    expect(opens()).toEqual([[1, 1200]]);
    expect(history()).toEqual([]);
    report({ 1: 1200 });
    tickAt('06:00:15');
    tickAt('06:19:59');
    expect(opens()).toEqual([[1, 1200]]);
    goTo('06:20:00');
    report();
    tickAt('06:20:15');
    expect(history()).toEqual(['1 opened schedule 2026-12-10', '1 closed timeout 2026-12-10']);
  });

  it('opens for the rest of the window if the tick is late', () => {
    tickAt('06:00:14.200');
    expect(opens()).toEqual([[1, 1186]]);
  });

  it('runs again the next day', () => {
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:20:00');
    report();
    goTo('2026-12-11T06:00:00+02:00');
    api.scheduler.tick();
    expect(opens()).toHaveLength(2);
  });

  it('is not started again after a manual close', async () => {
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:05:00');
    await api.app.inject({ method: 'POST', url: '/taps/1/close' });
    report();
    tickAt('06:05:15');
    expect(opens()).toHaveLength(1);
    expect(history().at(-1)).toBe('1 closed manual 2026-12-10');
  });

  it('is not stopped or repeated when the schedule is edited, disabled or deleted', () => {
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:05:00');
    schedules.update(1, 1, { startTime: '06:10' }, now);
    tickAt('06:10:00');
    schedules.update(1, 1, { enabled: false }, now);
    tickAt('06:11:00');
    schedules.delete(1, 1);
    tickAt('06:12:00');
    expect(api.transport.published).toHaveLength(1);
  });

  it('is sent again if the device does not answer', () => {
    tickAt('06:00:00');
    tickAt('06:00:15');
    tickAt('06:00:30');
    expect(opens()).toEqual([[1, 1200]]);
    tickAt('06:00:45');
    expect(opens()).toEqual([
      [1, 1200],
      [1, 1155],
    ]);
  });

  it('is not sent again if the device rejects it', () => {
    tickAt('06:00:00');
    const rejection = { commandId: lastCommandId(), reason: 'UNKNOWN_TAP' };
    api.transport.receive(TOPICS.eventRejected, rejection);
    tickAt('06:01:00');
    tickAt('06:21:00');
    expect(opens()).toHaveLength(1);
    expect(history()).toEqual(['1 rejected schedule 2026-12-10 UNKNOWN_TAP']);
  });
});

describe('more than one schedule', () => {
  it('runs two taps at the same time', () => {
    addSchedule();
    addSchedule({ durationSec: 600 }, 2);
    connectDevice();
    tickAt('06:00:00');
    expect(opens()).toEqual([
      [1, 1200],
      [2, 600],
    ]);
  });

  it('runs back-to-back schedules of one tap, also if the tap has not closed yet', () => {
    addSchedule();
    addSchedule({ startTime: '06:20' });
    connectDevice();
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:19:59.500');
    report({ 1: 1 });
    tickAt('06:20:00');
    report({ 1: 1200 });
    expect(opens()).toEqual([
      [1, 1200],
      [1, 1200],
    ]);
    expect(history()).toEqual(['1 opened schedule 2026-12-10', '1 opened schedule 2026-12-10']);
  });

  it('runs the others if one fails', () => {
    addSchedule({ startTime: 'broken' });
    addSchedule({}, 2);
    connectDevice();
    tickAt('06:00:00');
    expect(opens()).toEqual([[2, 1200]]);
  });
});

describe('a tap that is already open manually', () => {
  beforeEach(() => {
    addSchedule();
    connectDevice();
    goTo('05:59:00');
  });

  it('is extended if it would close before the end of the window', () => {
    report({ 1: 300 });
    tickAt('06:00:00');
    expect(opens()).toEqual([[1, 1200]]);
    report({ 1: 1200 });
    expect(history()).toEqual(['1 opened manual', '1 opened schedule 2026-12-10']);
  });

  it('is left alone if it stays open long enough, and then runs from the schedule', async () => {
    report({ 1: 3600 });
    tickAt('06:00:00');
    tickAt('06:00:15');
    expect(opens()).toEqual([]);
    expect(history()).toEqual(['1 opened manual', '1 opened schedule 2026-12-10']);
    const response = await api.app.inject({
      method: 'POST',
      url: '/taps/1/open',
      payload: { durationSec: 60 },
    });
    expect(response.json()).toMatchObject({ error: 'TAP_RUNNING_FROM_SCHEDULE' });
  });
});

describe('the device', () => {
  beforeEach(() => {
    addSchedule();
  });

  it('gets the rest of the window as soon as it comes online', () => {
    tickAt('06:00:00');
    goTo('06:05:00');
    report();
    expect(opens()).toEqual([]);
    setOnline(true);
    expect(opens()).toEqual([[1, 900]]);
  });

  it('gets nothing until it reports a fresh state', () => {
    const taps = [{ tapId: 1, open: false }];
    api.transport.receive(TOPICS.state, { ...BOOT, active: true, taps }, true);
    setOnline(true);
    tickAt('06:00:00');
    expect(opens()).toEqual([]);
    report();
    expect(opens()).toEqual([[1, 1200]]);
  });

  it('gets nothing until it reports that it is active', () => {
    report({}, { active: false });
    setOnline(true);
    tickAt('06:00:00');
    expect(opens()).toEqual([]);
    report();
    expect(opens()).toEqual([[1, 1200]]);
  });

  it('that is offline for the whole window is logged once', () => {
    tickAt('06:00:00');
    tickAt('06:20:00');
    tickAt('06:20:15');
    connectDevice();
    expect(opens()).toEqual([]);
    expect(history()).toEqual(['1 skipped schedule 2026-12-10 OFFLINE']);
  });

  describe('that restarts', () => {
    const reboot = { bootId: '00000002', uptimeSec: 3, resetReason: 'BROWNOUT' } as const;
    beforeEach(() => {
      connectDevice();
      tickAt('06:00:00');
    });

    it('during a run does not continue it', () => {
      report({ 1: 1200 });
      goTo('06:05:00');
      report({}, { boot: reboot });
      tickAt('06:05:15');
      expect(opens()).toHaveLength(1);
      expect(history()).toEqual([
        '1 opened schedule 2026-12-10',
        '1 closed boot 2026-12-10 BROWNOUT',
      ]);
    });

    it.each(['06:00:05', '06:02:00'])(
      'before it confirms the open is not asked again: opening may be the cause (%s)',
      (time) => {
        goTo(time);
        report({}, { boot: reboot });
        tickAt('06:03:00');
        tickAt('06:21:00');
        expect(opens()).toHaveLength(1);
        expect(history()).toEqual(['1 skipped boot 2026-12-10 BROWNOUT']);
      },
    );
  });

  it('can get an open in the same second as its boot', () => {
    goTo('06:00:00');
    report({}, { boot: { ...BOOT, uptimeSec: 0 } });
    setOnline(true);
    goTo('06:00:00.300');
    report({ 1: 1200 }, { boot: { ...BOOT, uptimeSec: 0 } });
    expect(history()).toEqual(['1 opened schedule 2026-12-10']);
  });
});

describe('an inactive system', () => {
  it('is logged exactly once, also after several ticks and a backend restart', async () => {
    addSchedule();
    connectDevice();
    api.system.setActive(false);
    tickAt('06:00:00');
    tickAt('06:00:15');
    tickAt('06:10:00');
    await restartBackend();
    api.system.setActive(false);
    tickAt('06:10:15');
    tickAt('06:21:00');
    expect(opens()).toEqual([]);
    expect(history()).toEqual(['1 skipped schedule 2026-12-10 INACTIVE']);
  });

  it('skips the window, also if it becomes active during it', () => {
    addSchedule();
    connectDevice();
    api.system.setActive(false);
    tickAt('06:00:00');
    api.system.setActive(true);
    tickAt('06:05:00');
    expect(opens()).toEqual([]);
    expect(history()).toEqual(['1 skipped schedule 2026-12-10 INACTIVE']);
  });
});

describe('a window that crosses midnight', () => {
  beforeEach(() => {
    addSchedule({ days: ['THU'], startTime: '23:50' });
  });

  it.each([false, true])('runs once, as Thursday (backend restart: %s)', async (restart) => {
    connectDevice();
    tickAt('23:50:00');
    expect(opens()).toEqual([[1, 1200]]);
    report({ 1: 1200 });
    const opensSent = restart ? 0 : 1; // The new backend has its own fake broker.
    if (restart) await restartBackend();
    goTo('2026-12-11T00:01:00+02:00');
    report({ 1: 540 });
    setOnline(true);
    tickAt('2026-12-11T00:05:00+02:00');
    goTo('2026-12-11T00:10:00+02:00');
    report();
    tickAt('2026-12-11T00:10:15+02:00');
    expect(opens()).toHaveLength(opensSent);
    expect(history()).toEqual(['1 opened schedule 2026-12-10', '1 closed timeout 2026-12-10']);
  });

  it('runs the rest if the device comes online after midnight', () => {
    tickAt('23:50:00');
    goTo('2026-12-11T00:04:00+02:00');
    connectDevice();
    report({ 1: 360 });
    expect(opens()).toEqual([[1, 360]]);
    expect(history()).toEqual(['1 opened schedule 2026-12-10']);
  });
});

describe('a schedule that was changed', () => {
  beforeEach(connectDevice);

  it.each<[string, () => void]>([
    ['created', () => schedules.create(1, input, now)],
    ['moved to this time', () => schedules.update(1, 1, { startTime: '06:00' }, now)],
  ])('%s during its window does not run now, but does the next day', (name, change) => {
    if (name !== 'created') addSchedule({ startTime: '08:00' });
    goTo('06:05:00');
    change();
    api.scheduler.tick();
    tickAt('06:21:00');
    expect([opens(), history()]).toEqual([[], []]);

    tickAt('2026-12-11T06:00:00+02:00');
    report({ 1: 1200 });
    expect(opens()).toEqual([[1, 1200]]);
    expect(history()).toEqual(['1 opened schedule 2026-12-11']);
  });

  it.each(['06:00:00', '06:05:00'])(
    'during its window (%s) does not start, and is not logged',
    (time) => {
      const { id } = addSchedule({ enabled: false });
      goTo(time);
      schedules.update(1, id, { enabled: true }, now);
      api.scheduler.tick();
      tickAt('06:21:00');
      expect(opens()).toEqual([]);
      expect(history()).toEqual([]);
    },
  );

  it('just before its window runs', () => {
    goTo('05:59:59');
    addSchedule({}, 1, now);
    tickAt('06:00:00');
    expect(opens()).toEqual([[1, 1200]]);
  });

  it('to a later time, after it already ran today, runs from its next day', () => {
    const { id } = addSchedule();
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:20:00');
    report();
    goTo('07:00:00');
    schedules.update(1, id, { startTime: '18:00' }, now);
    tickAt('18:00:00');
    expect(opens()).toHaveLength(1);
    tickAt('2026-12-11T18:00:00+02:00');
    expect(opens()).toHaveLength(2);
  });

  it('does nothing while it is disabled', () => {
    addSchedule({ enabled: false });
    tickAt('06:00:00');
    tickAt('06:21:00');
    expect(opens()).toEqual([]);
    expect(history()).toEqual([]);
  });
});

describe('after the backend was down', () => {
  it('logs each missed run of the last 7 days once', () => {
    schedules.create(1, input, new Date('2026-11-01T12:00:00+02:00'));
    tickAt('07:00:00');
    tickAt('07:00:15');
    expect(history()).toEqual(
      ['03', '04', '05', '06', '07', '08', '09', '10'].map(
        (day) => `1 skipped schedule 2026-12-${day} NOT_RUNNING`,
      ),
    );
  });

  it('starts in the middle of a window with the rest of it', () => {
    addSchedule();
    goTo('06:10:00');
    api.scheduler.tick();
    connectDevice();
    expect(opens()).toEqual([[1, 600]]);
  });

  it('does not reopen a tap that was closed manually in the same window', async () => {
    addSchedule();
    connectDevice();
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('06:05:00');
    await api.app.inject({ method: 'POST', url: '/taps/1/close' });
    report();

    await restartBackend();
    tickAt('06:06:00');
    connectDevice();
    tickAt('06:06:15');
    tickAt('06:21:00');
    expect(opens()).toEqual([]);
    expect(history()).toEqual(['1 opened schedule 2026-12-10', '1 closed manual 2026-12-10']);
  });

  it('does not start a run again that was already logged', () => {
    const { id } = addSchedule();
    const run = { scheduleId: id, occurrenceDate: '2026-12-10' };
    new EventRepository(api.db).add({ tapId: 1, type: 'opened', source: 'schedule', ...run }, now);
    goTo('06:10:00');
    report({ 1: 600 });
    setOnline(true);
    api.scheduler.tick();
    expect(opens()).toEqual([]);
  });
});

describe('the clock', () => {
  it('must be synced first; then the scheduler starts at once', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await api.app.close();
    synced = false;
    build();
    addSchedule();
    connectDevice();
    tickAt('06:00:00');
    expect([opens(), history()]).toEqual([[], []]);
    synced = true;
    vi.advanceTimersByTime(5000);
    expect(opens()).toEqual([[1, 1200]]);
  });

  it('can jump into a window: the tap opens after the fresh report', () => {
    addSchedule();
    connectDevice();
    now = new Date('2026-12-10T06:05:00+02:00'); // realMs stays the same.
    api.scheduler.tick();
    expect(opens()).toEqual([]);
    report();
    expect(opens()).toEqual([[1, 900]]);
  });

  it('can jump back over a run without repeating it', () => {
    addSchedule();
    connectDevice();
    tickAt('06:00:00');
    report({ 1: 1200 });
    now = new Date(BEFORE);
    report({ 1: 1190 });
    tickAt('06:00:00');
    expect(opens()).toHaveLength(1);
  });

  it('runs a time that is missing in March once, an hour later: 02:30 at 03:30', () => {
    goTo('2026-03-27T00:00:00+02:00');
    schedules.create(1, { ...input, startTime: '02:30' }, now);
    connectDevice();
    tickAt('2026-03-27T01:59:59+02:00');
    tickAt('2026-03-27T03:00:00+03:00'); // One second later.
    tickAt('2026-03-27T03:29:59+03:00');
    expect(opens()).toEqual([]);
    tickAt('2026-03-27T03:30:00+03:00');
    report({ 1: 1200 });
    goTo('2026-03-27T03:50:00+03:00');
    report();
    tickAt('2026-03-27T04:30:00+03:00');
    expect(opens()).toEqual([[1, 1200]]);
    expect(history()).toEqual(['1 opened schedule 2026-03-27', '1 closed timeout 2026-03-27']);
  });

  it('runs a time that happens twice in October only once', () => {
    goTo('2026-10-25T00:00:00+03:00');
    schedules.create(1, { ...input, startTime: '01:30' }, now);
    connectDevice();
    tickAt('2026-10-25T01:30:00+03:00');
    report({ 1: 1200 });
    goTo('2026-10-25T01:50:00+03:00');
    report();
    tickAt('2026-10-25T01:30:00+02:00');
    expect(opens()).toHaveLength(1);
  });
});

describe('the timer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    addSchedule();
    connectDevice();
  });

  it('ticks at the start and every 15 seconds, until it is stopped', () => {
    const tick = vi.spyOn(api.scheduler, 'tick');
    api.scheduler.start();
    expect(tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * TICK_INTERVAL_MS);
    expect(tick).toHaveBeenCalledTimes(3);
    api.scheduler.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('skips a tick while the previous one is still running', () => {
    addSchedule({}, 2);
    const list = vi.spyOn(ScheduleRepository.prototype, 'list');
    const publish = api.transport.publish.bind(api.transport);
    // The status arrives while the first open is being sent, which asks for another tick.
    vi.spyOn(api.transport, 'publish').mockImplementation((spec, payload) => {
      setOnline(true);
      return publish(spec, payload);
    });
    tickAt('06:00:00');
    expect(list).toHaveBeenCalledTimes(1);
    expect(opens()).toEqual([
      [1, 1200],
      [2, 1200],
    ]);
    list.mockRestore();
  });
});

describe('nextRunAt', () => {
  const next = async () => {
    const response = await api.app.inject({ url: '/schedules' });
    return scheduleListSchema.parse(response.json()).map(({ nextRunAt }) => nextRunAt);
  };
  const TODAY = '2026-12-10T04:00:00.000Z';
  const TOMORROW = '2026-12-11T04:00:00.000Z';

  it('is the next start, and null for a disabled schedule', async () => {
    addSchedule();
    addSchedule({ enabled: false }, 2);
    expect(await next()).toEqual([TODAY, null]);
    goTo('06:00:00');
    expect(await next()).toEqual([TOMORROW, null]);
  });

  it('is on the next day if the schedule was moved after it already ran', async () => {
    const { id } = addSchedule({ days: ['THU'] });
    connectDevice();
    tickAt('06:00:00');
    report({ 1: 1200 });
    goTo('07:00:00');
    schedules.update(1, id, { startTime: '18:00' }, now);
    expect(await next()).toEqual(['2026-12-17T16:00:00.000Z']);
  });

  it('is today if the schedule was moved before it ran', async () => {
    const { id } = addSchedule();
    schedules.update(1, id, { startTime: '18:00' }, now);
    expect(await next()).toEqual(['2026-12-10T16:00:00.000Z']);
  });

  it('follows the clock change in March: 02:30 runs at 03:30', async () => {
    goTo('2026-03-27T00:00:00+02:00');
    schedules.create(1, { ...input, startTime: '02:30' }, now);
    expect(await next()).toEqual(['2026-03-27T00:30:00.000Z']);
  });
});
