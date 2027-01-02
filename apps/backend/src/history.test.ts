import { HISTORY_URL, historySchema, type History, type HistoryItem } from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventRepository, type NewEvent } from './repositories/events.js';
import { buildTestApi } from './testing/test-api.js';

/** Thursday, 12:00 at home. Winter time is UTC+2. */
const NOW = '2026-12-10T12:00:00+02:00';

let now: Date;
let api: ReturnType<typeof buildTestApi>;
let log: EventRepository;
beforeEach(() => {
  now = new Date(NOW);
  api = buildTestApi({ now: () => now });
  log = new EventRepository(api.db);
});
afterEach(async () => {
  await api.app.close();
});

/** A time at home on December 10, or a full local time such as 2026-12-09T23:50. */
function home(time: string): Date {
  return new Date(`${time.includes('T') ? time : `2026-12-10T${time}`}+02:00`);
}

const add = (time: string, event: NewEvent) => log.add(event, home(time));
const opened = (time: string, source: 'manual' | 'schedule' = 'manual', tapId = 1) =>
  add(time, { tapId, type: 'opened', source });
const closed = (time: string, source: NewEvent['source'] = 'timeout', tapId = 1) =>
  add(time, { tapId, type: 'closed', source });
const offline = (time: string) =>
  add(time, { type: 'offline', source: 'device', reason: 'CONNECTION_LOST' });
const online = (time: string, bootId = 'boot-1', reason?: string) =>
  add(time, { type: 'online', source: 'device', bootId, reason });
const restarted = (time: string, bootId: string, reason = 'POWER_ON') =>
  add(time, { type: 'restarted', source: 'device', bootId, reason });

async function get(query = ''): Promise<History> {
  const response = await api.app.inject({ method: 'GET', url: `${HISTORY_URL}${query}` });
  expect(response.statusCode).toBe(200);
  return historySchema.parse(response.json());
}
/** The items of all days, without what most tests do not look at. */
const items = async (query = '') => (await get(query)).days.flatMap((day) => day.items);
const kinds = (list: readonly HistoryItem[]) => list.map(({ kind, id }) => `${kind} ${String(id)}`);
const at = (time: string) => home(time).toISOString();

it('is empty when nothing was saved', async () => {
  expect(await get()).toEqual({ days: [], nextBefore: null });
});

describe('runs', () => {
  it('joins an open and its close, with what caused each', async () => {
    const { id } = opened('06:00', 'schedule', 3);
    closed('06:20', 'timeout', 3);
    expect(await get()).toEqual({
      days: [
        {
          date: '2026-12-10',
          items: [
            {
              kind: 'run',
              id,
              at: at('06:00'),
              tapId: 3,
              openedBy: 'schedule',
              extendedAt: [],
              closedAt: at('06:20'),
              closedBy: 'timeout',
            },
          ],
          shortDrops: { count: 0, byHour: [] },
        },
      ],
      nextBefore: null,
    });
  });

  it('does not mix up taps that are open together', async () => {
    opened('06:00', 'manual', 1);
    opened('06:05', 'manual', 2);
    closed('06:10', 'manual', 1);
    closed('06:15', 'system', 2);
    expect(await items()).toMatchObject([
      { tapId: 2, at: at('06:05'), closedAt: at('06:15'), closedBy: 'system' },
      { tapId: 1, at: at('06:00'), closedAt: at('06:10'), closedBy: 'manual' },
    ]);
  });

  it('has no close while the tap is open', async () => {
    opened('11:50');
    expect(await items()).toMatchObject([{ closedAt: null, closedBy: null }]);
  });

  it('is one run when a schedule starts while the tap is open', async () => {
    opened('05:50');
    opened('06:00', 'schedule');
    closed('06:20');
    expect(await items()).toMatchObject([
      { at: at('05:50'), openedBy: 'manual', extendedAt: [at('06:00')], closedAt: at('06:20') },
    ]);
  });

  it('belongs to the day it started, also over midnight', async () => {
    opened('2026-12-09T23:50');
    closed('00:10');
    const { days } = await get();
    expect(days).toMatchObject([{ date: '2026-12-09', items: [{ closedAt: at('00:10') }] }]);
  });

  it('is complete and shown once when a page ends in the middle of it', async () => {
    opened('2026-12-08T23:50');
    opened('2026-12-08T23:55', 'schedule');
    opened('2026-12-09T00:05', 'schedule');
    closed('2026-12-09T00:10');
    expect(await items('?before=2026-12-09')).toMatchObject([
      {
        at: at('2026-12-08T23:50'),
        extendedAt: [at('2026-12-08T23:55'), at('2026-12-09T00:05')],
        closedAt: at('2026-12-09T00:10'),
      },
    ]);
    // The newer page starts in the middle of it: what is there is not a run of its own.
    const { id } = opened('06:00');
    expect(kinds(await items('?before=2026-12-16'))).toEqual([`run ${String(id)}`]);
  });

  it('does not know the time of a close that the clock put before its open', async () => {
    opened('06:00');
    closed('05:30', 'boot'); // After a power cut, before the clock was synced.
    opened('08:00');
    closed('08:10');
    expect(await items()).toMatchObject([
      { at: at('08:00'), closedAt: at('08:10') },
      { at: at('06:00'), closedAt: null, closedBy: 'boot' },
    ]);
  });
});

describe('skipped and rejected', () => {
  const skipped = (time: string, event: Partial<NewEvent>) =>
    add(time, {
      tapId: 2,
      type: 'skipped',
      source: 'schedule',
      scheduleId: 5,
      reason: 'INACTIVE',
      ...event,
    });

  it('shows a skipped run on the day it was planned for, not the day it was logged', async () => {
    skipped('11:00', {
      occurrenceDate: '2026-12-07',
      scheduledAt: at('2026-12-07T06:30'),
      reason: 'NOT_RUNNING',
    });
    expect((await get()).days).toMatchObject([
      {
        date: '2026-12-07',
        items: [{ kind: 'skipped', tapId: 2, at: at('2026-12-07T06:30'), reason: 'NOT_RUNNING' }],
      },
    ]);
  });

  it('finds it on an older page, though it was logged later', async () => {
    opened('11:30');
    skipped('11:00', { occurrenceDate: '2026-12-03', scheduledAt: at('2026-12-03T06:30') });
    const first = await get();
    expect(first.days.map(({ date }) => date)).toEqual(['2026-12-10']);
    expect(first.nextBefore).toBe('2026-12-04');
    const second = await get(`?before=${String(first.nextBefore)}`);
    expect(second.days.map(({ date }) => date)).toEqual(['2026-12-03']);
    expect(second.nextBefore).toBeNull();
  });

  it('has only the day of an old event without a planned time, and lists it last', async () => {
    skipped('06:30', { occurrenceDate: '2026-12-10' });
    opened('00:01');
    closed('00:02');
    const list = await items();
    expect(list.map(({ kind }) => kind)).toEqual(['run', 'skipped']);
    expect(list[1]).toMatchObject({ at: null });
  });

  it('calls a restart of the ESP32 by its name', async () => {
    skipped('06:30', {
      occurrenceDate: '2026-12-10',
      scheduledAt: at('06:30'),
      source: 'boot',
      reason: 'BROWNOUT',
    });
    expect(await items()).toMatchObject([{ kind: 'skipped', reason: 'RESTARTED' }]);
  });

  it('has the rejected commands', async () => {
    add('07:00', {
      tapId: 4,
      type: 'rejected',
      source: 'manual',
      reason: 'SYSTEM_INACTIVE',
    });
    expect(await items()).toMatchObject([
      { kind: 'rejected', tapId: 4, requestedBy: 'manual', reason: 'SYSTEM_INACTIVE' },
    ]);
  });
});

describe('the order is by time, not by when it was saved', () => {
  it('sorts a restart by its boot time and a drop by when it was noticed', async () => {
    const run = opened('10:03');
    closed('10:04');
    const second = opened('10:20:02');
    const drop = offline('10:20:00'); // Saved 5 s late.
    const boot = restarted('10:01', 'boot-2'); // Saved when it was heard again.
    online('10:30', 'boot-2');
    expect(kinds(await items())).toEqual([
      `run ${String(second.id)}`,
      `offline ${String(drop.id)}`,
      `run ${String(run.id)}`,
      `restarted ${String(boot.id)}`,
    ]);
  });

  it('puts each on the day of its time', async () => {
    opened('00:00:03');
    closed('00:01');
    offline('2026-12-09T23:59:58');
    online('00:30');
    restarted('2026-12-08T15:00', 'boot-2');
    const { days } = await get();
    expect(days.map(({ date, items: list }) => [date, list.map(({ kind }) => kind)])).toEqual([
      ['2026-12-10', ['run']],
      ['2026-12-09', ['offline']],
      ['2026-12-08', ['restarted']],
    ]);
  });

  it('uses the id only between equal times', async () => {
    const first = opened('09:00', 'manual', 1);
    const second = opened('09:00', 'manual', 2);
    const earlier = opened('08:59', 'manual', 3);
    expect(kinds(await items())).toEqual(
      [second, first, earlier].map(({ id }) => `run ${String(id)}`),
    );
  });
});

describe('the connection', () => {
  it('shows 5 minutes or more by itself, and only counts shorter drops', async () => {
    offline('08:00');
    online('08:05');
    offline('09:00');
    online('09:04:59');
    const { days } = await get();
    expect(days).toMatchObject([
      {
        items: [{ kind: 'offline', at: at('08:00'), until: at('08:05'), untilExact: true }],
        shortDrops: { count: 1, byHour: [{ hour: 9, count: 1 }] },
      },
    ]);
  });

  it('shows it without an end while it lasts, also if it just began', async () => {
    offline('11:59');
    expect((await get()).days).toMatchObject([
      { items: [{ kind: 'offline', until: null }], shortDrops: { count: 0 } },
    ]);
  });

  it('says when the time it came back is not exact', async () => {
    offline('08:00');
    online('10:00', 'boot-1', 'NOT_WATCHED');
    expect(await items()).toMatchObject([{ until: at('10:00'), untilExact: false }]);
  });

  it('finds the end after the last day of the page', async () => {
    offline('2026-12-05T20:00');
    online('2026-12-09T08:00');
    expect(await items('?before=2026-12-06')).toMatchObject([{ until: at('2026-12-09T08:00') }]);
  });

  it('keeps a day with 500 drops small', async () => {
    for (let i = 0; i < 500; i++) {
      const time = home('00:00:00').getTime() + i * 80_000;
      log.add({ type: 'offline', source: 'device', reason: 'CONNECTION_LOST' }, new Date(time));
      log.add({ type: 'online', source: 'device', bootId: 'boot-1' }, new Date(time + 2_000));
    }
    opened('06:00');
    closed('06:20');
    const { days } = await get();
    expect(days).toHaveLength(1);
    expect(days[0]?.items).toHaveLength(1);
    expect(days[0]?.shortDrops.count).toBe(500);
    expect(days[0]?.shortDrops.byHour).toHaveLength(12);
    expect(days[0]?.shortDrops.byHour[0]).toEqual({ hour: 0, count: 45 });
  });

  describe('a restart', () => {
    it('explains its short drop, which is then not counted', async () => {
      restarted('09:59:56', 'boot-2', 'BROWNOUT'); // Saved first on a fast reconnect.
      offline('10:00:00');
      online('10:00:01', 'boot-2');
      const { days } = await get();
      expect(days).toMatchObject([
        { items: [{ kind: 'restarted', reason: 'BROWNOUT' }], shortDrops: { count: 0 } },
      ]);
    });

    it('does not explain later drops of the same boot', async () => {
      offline('10:00:00');
      restarted('10:00:20', 'boot-2');
      online('10:00:30', 'boot-2');
      offline('10:01:00');
      online('10:01:10', 'boot-2');
      offline('11:00:00');
      online('11:00:10', 'boot-2');
      expect((await get()).days[0]?.shortDrops.count).toBe(2);
    });

    it('does not explain a drop long after it, if its own drop was missed', async () => {
      restarted('09:00', 'boot-2');
      offline('10:00');
      online('10:01', 'boot-2');
      expect((await get()).days[0]?.shortDrops.count).toBe(1);
    });

    it('explains a drop just after midnight', async () => {
      restarted('2026-12-09T23:59:58', 'boot-2');
      offline('00:00:02');
      online('00:00:03', 'boot-2');
      const days = (await get()).days;
      expect(days.map(({ date, shortDrops }) => [date, shortDrops.count])).toEqual([
        ['2026-12-09', 0],
      ]);
      // Also on a page that starts at that midnight.
      opened('06:00');
      expect((await get('?before=2026-12-17')).days).toMatchObject([
        { date: '2026-12-10', shortDrops: { count: 0 } },
      ]);
    });

    it('is shown next to a long offline period', async () => {
      offline('08:00');
      restarted('08:44', 'boot-2');
      online('08:45', 'boot-2');
      expect((await items()).map(({ kind }) => kind)).toEqual(['restarted', 'offline']);
    });
  });
});

describe('pages', () => {
  const day = (date: string) => {
    opened(`${date}T06:00`);
    closed(`${date}T06:10`);
  };
  const dates = ({ days }: History) => days.map(({ date }) => date);

  it('has 7 days, up to and including today', async () => {
    for (const date of ['02', '03', '04', '10']) day(`2026-12-${date}`);
    const first = await get();
    expect(dates(first)).toEqual(['2026-12-10', '2026-12-04']);
    expect(first.nextBefore).toBe('2026-12-04');
    const second = await get('?before=2026-12-04');
    expect(dates(second)).toEqual(['2026-12-03', '2026-12-02']);
    expect(second.nextBefore).toBeNull();
  });

  it('jumps over weeks without anything', async () => {
    day('2026-10-26'); // Written in winter time.
    day('2026-12-10');
    const first = await get();
    expect(first.nextBefore).toBe('2026-10-27');
    expect(dates(await get('?before=2026-10-27'))).toEqual(['2026-10-26']);
  });

  it('starts with the last days that have something', async () => {
    day('2026-11-01');
    expect(dates(await get())).toEqual(['2026-11-01']);
  });

  it('uses days at home, also when the clock changes', async () => {
    // October 25, 2026: 02:00 summer time (UTC+3) becomes 01:00 winter time (UTC+2).
    const utc = (time: string, tapId: number) =>
      log.add({ tapId, type: 'opened', source: 'manual' }, new Date(time));
    utc('2026-10-24T20:59:59Z', 1); // 23:59:59 on the 24th.
    utc('2026-10-24T21:00:00Z', 2); // 00:00 on the 25th.
    utc('2026-10-25T21:59:59Z', 3); // 23:59:59 on the 25th, 25 hours long.
    utc('2026-10-25T22:00:00Z', 4); // 00:00 on the 26th.
    const { days } = await get('?before=2026-10-27');
    expect(
      days.map(({ date, items: list }) => [
        date,
        list.map((item) => (item.kind === 'run' ? item.tapId : 0)),
      ]),
    ).toEqual([
      ['2026-10-26', [4]],
      ['2026-10-25', [3, 2]],
      ['2026-10-24', [1]],
    ]);
  });

  it.each(['yesterday', '2026-13-01', '2026-2-1', '', '2026-12-10T00:00:00Z'])(
    'refuses before=%s',
    async (before) => {
      const url = `${HISTORY_URL}?before=${before}`;
      const response = await api.app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'VALIDATION_ERROR' });
    },
  );
});
