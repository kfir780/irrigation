import {
  SSE_EVENTS,
  type History,
  type HistoryDay,
  type HistoryItem,
  type HistoryRun,
  type SseState,
} from '@irrigation/contract';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryApi } from './queries/query-api.ts';
import { HISTORY_HREF } from './router.ts';
import { FakeLiveSources } from './testing/fake-live-source.ts';
import { renderApp, settle } from './testing/render-app.ts';
import { systemState } from './testing/states.ts';
import { strings } from './text/strings.ts';

const NOW = new Date('2026-12-31T10:00:00Z'); // Thursday 12:00 at home.

const getHistory = vi.fn<QueryApi['getHistory']>();
const listTaps = vi.fn<QueryApi['listTaps']>();
const listSchedules = vi.fn<QueryApi['listSchedules']>();
const noCommand = () => Promise.reject(new Error('No commands in these tests'));

let sources: FakeLiveSources;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  sources = new FakeLiveSources();
  getHistory.mockReset();
  listSchedules.mockReset().mockResolvedValue([]);
  listTaps.mockReset().mockResolvedValue([{ id: 2, name: 'Roses' }]);
});
afterEach(() => {
  window.location.hash = '';
  vi.useRealTimers();
});

/** A time at home on December 31, or a full local time such as 2026-12-30T23:50. */
const home = (time: string) =>
  new Date(`${time.includes('T') ? time : `2026-12-31T${time}`}+02:00`).toISOString();

let nextId = 1;
function run(from: string, to: string | null, changes: Partial<HistoryRun> = {}): HistoryRun {
  return {
    kind: 'run',
    id: nextId++,
    at: home(from),
    tapId: 1,
    openedBy: 'manual',
    extendedAt: [],
    closedAt: to === null ? null : home(to),
    closedBy: to === null ? null : 'timeout',
    ...changes,
  };
}
function day(date: string, ...items: HistoryItem[]): HistoryDay {
  return { date, items, shortDrops: { count: 0, byHour: [] } };
}
const today = (...items: HistoryItem[]) => day('2026-12-31', ...items);
const page = (nextBefore: string | null, ...days: HistoryDay[]): History => ({ days, nextBefore });

async function receive(changes: Partial<SseState> = {}): Promise<void> {
  act(() => {
    sources.latest.receiveState(systemState(changes));
  });
  await settle();
}
/** The backend saved something. */
async function historyChanged(): Promise<void> {
  act(() => {
    sources.latest.receive(SSE_EVENTS.historyChanged, '{}');
  });
  await settle();
}
const receiveOpen = (tap1Open: boolean) =>
  receive({
    taps: [
      { tapId: 1, name: 'דשא', open: tap1Open },
      { tapId: 2, name: 'Roses', open: false },
    ],
  });

async function open(hash = HISTORY_HREF): Promise<void> {
  window.location.hash = hash;
  const commands = { openTap: noCommand, closeTap: noCommand, setActive: noCommand };
  renderApp(sources, commands, { listTaps, listSchedules, getHistory });
  await settle();
}
async function click(name: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
}

/** The lines of each item on screen. */
const rows = () =>
  screen.queryAllByRole('listitem').map((row) => [...row.children].map((line) => line.textContent));
const dayNames = () =>
  screen.queryAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent);

/** The row of one item, on an otherwise empty screen. */
async function show(item: HistoryItem, state: Partial<SseState> = {}) {
  getHistory.mockResolvedValue(page(null, today(item)));
  await open();
  await receive(state);
  return rows()[0];
}

describe('a run', () => {
  it('has the tap, the times, and why it opened and closed', async () => {
    expect(await show(run('06:00', '06:20', { openedBy: 'schedule' }))).toEqual([
      'דשא',
      '06:00 עד 06:20 (20 דקות)',
      'לפי תזמון',
      'נסגר בסוף הזמן',
    ]);
  });

  it.each([
    ['one minute', '06:00', '06:01', '06:00 עד 06:01 (דקה אחת)'],
    ['less than a minute', '06:00', '06:00:59', '06:00 (פחות מדקה)'],
    ['less than a minute into the next one', '06:00:50', '06:01:10', '06:00 (פחות מדקה)'],
    ['past midnight', '2026-12-30T23:50', '00:10', '23:50 עד 00:10 למחרת (20 דקות)'],
  ])('of %s', async (_name, from, to, expected) => {
    expect((await show(run(from, to)))?.[1]).toBe(expected);
  });

  it('that is still open', async () => {
    expect(await show(run('11:50', null))).toEqual([
      'דשא',
      'נפתח ב-11:50, עדיין פתוח',
      'הופעל ידנית',
    ]);
  });

  it('that was open when the contact with the device was lost', async () => {
    expect((await show(run('11:50', null), { online: false }))?.[1]).toBe(
      'נפתח ב-11:50, לא ידוע אם נסגר',
    );
  });

  it('with an unknown closing time', async () => {
    expect(await show(run('06:00', null, { closedBy: 'boot' }))).toEqual([
      'דשא',
      'נפתח ב-06:00, שעת הסגירה לא ידועה',
      'הופעל ידנית',
      'נסגר כי בקר ההשקיה הופעל מחדש',
    ]);
  });

  it.each([
    ['manual', ['06:00'], 'הופעל ידנית, וב-06:00 התחיל גם תזמון'],
    ['schedule', ['06:00'], 'לפי תזמון, וב-06:00 התחיל גם תזמון נוסף'],
    ['manual', ['06:00', '06:10'], 'הופעל ידנית, וב-06:00 וב-06:10 התחילו גם תזמונים'],
    ['schedule', ['06:00', '06:10'], 'לפי תזמון, וב-06:00 וב-06:10 התחילו גם תזמונים נוספים'],
  ] as const)('opened by %s, when schedules start at %j', async (openedBy, times, expected) => {
    const extendedAt = times.map(home);
    expect((await show(run('05:50', '06:20', { openedBy, extendedAt })))?.[2]).toBe(expected);
  });

  it.each([
    ['manual', 'נעצר ידנית'],
    ['system', 'נסגר כי מערכת ההשקיה כובתה'],
  ] as const)('closed by %s', async (closedBy, expected) => {
    expect((await show(run('06:00', '06:10', { closedBy })))?.[3]).toBe(expected);
  });
});

describe('a run that did not happen', () => {
  const skipped = { kind: 'skipped', id: 900, tapId: 2, at: home('06:30') } as const;

  it.each([
    ['INACTIVE', 'מערכת ההשקיה הייתה כבויה'],
    ['OFFLINE', 'לא היה אפשר לפתוח את הברז בזמן התזמון'],
    ['NOT_RUNNING', 'השרת היה כבוי או עוד לא היה מוכן'],
    ['RESTARTED', 'בקר ההשקיה הופעל מחדש בזמן הפתיחה'],
  ] as const)('because of %s', async (reason, expected) => {
    expect(await show({ ...skipped, reason })).toEqual([
      'Roses',
      'ההשקיה של 06:30 לא התקיימה',
      expected,
    ]);
  });

  it('without a planned time', async () => {
    expect(await show({ ...skipped, at: null, reason: 'NOT_RUNNING' })).toEqual([
      'Roses',
      'השקיה לפי תזמון לא התקיימה',
      'השרת היה כבוי או עוד לא היה מוכן',
      'השעה המתוכננת לא נשמרה',
    ]);
  });

  it.each([
    ['manual', 'SYSTEM_INACTIVE', 'פקודה ידנית', 'מערכת ההשקיה הייתה כבויה'],
    ['schedule', 'DURATION_TOO_LONG', 'פקודה לפי תזמון', 'משך ההשקיה היה ארוך מדי'],
    ['manual', 'UNKNOWN_TAP', 'פקודה ידנית', 'הבקר לא מכיר את הברז הזה'],
  ] as const)('because the device refused (%s, %s)', async (requestedBy, reason, who, why) => {
    const item = { kind: 'rejected', id: 901, tapId: 1, at: home('07:00') } as const;
    expect(await show({ ...item, requestedBy, reason })).toEqual([
      'דשא',
      '07:00, בקר ההשקיה לא ביצע את הפקודה',
      who,
      why,
    ]);
  });
});

describe('the screen', () => {
  it('is reached from the home screen, and leads back', async () => {
    getHistory.mockResolvedValue(page(null));
    await open('');
    await receive();
    expect(getHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: strings.history }));
    await settle(10);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(strings.history);
    fireEvent.click(screen.getByRole('link', { name: strings.back }));
    await settle(10);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(strings.appTitle);
  });

  it('groups by day, newest first', async () => {
    getHistory.mockResolvedValue(
      page(
        null,
        today(run('07:00', '07:10'), run('06:00', '06:10')),
        day('2026-12-29', run('2026-12-29T06:00', '2026-12-29T06:10')),
      ),
    );
    await open();
    await receive();
    expect(dayNames()).toEqual(['היום', 'יום שלישי 29.12']);
    expect(screen.getByText(strings.noOlderDays)).toBeTruthy();
    const section = screen.getByRole('region', { name: 'היום' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(2);
  });

  it('says when there is no history at all', async () => {
    getHistory.mockResolvedValue(page(null));
    await open();
    expect(screen.getByText(strings.noHistory)).toBeTruthy();
    expect(screen.queryByRole('button', { name: strings.showOlder })).toBeNull();
  });

  it('names a tap also before the live state arrives, or if it is not known', async () => {
    getHistory.mockResolvedValue(
      page(null, today(run('07:00', '07:10', { tapId: 2 }), run('06:00', '06:10', { tapId: 9 }))),
    );
    await open();
    expect(rows().map(([name]) => name)).toEqual(['Roses', 'ברז 9']);
  });

  it('loads again if something changes before the first answer, which may be too old', async () => {
    let answerFirst: (history: History) => void = () => undefined;
    getHistory.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)));
    await open('');
    await receiveOpen(true);
    fireEvent.click(screen.getByRole('link', { name: strings.history }));
    await settle(10);
    getHistory.mockResolvedValue(page(null, today(run('11:50', '11:59'))));
    await receiveOpen(false);
    await historyChanged();
    answerFirst(page(null, today(run('11:50', null))));
    await settle();
    expect(rows()[0]?.[1]).toBe('11:50 עד 11:59 (9 דקות)');
  });

  it('can try again after it could not be loaded', async () => {
    getHistory.mockRejectedValue(new Error('No connection'));
    await open();
    expect(screen.getByText(strings.loading)).toBeTruthy();
    await settle(30_000); // The query's own retries.
    expect(screen.getByText(strings.historyNotLoaded)).toBeTruthy();
    getHistory.mockResolvedValue(page(null, today(run('06:00', '06:10'))));
    await click(strings.tryAgain);
    expect(screen.queryByText(strings.historyNotLoaded)).toBeNull();
    expect(rows()).toHaveLength(1);
  });
});

describe('older days', () => {
  const NOV_1 = day('2026-11-01', run('2026-11-01T06:00', '2026-11-01T06:10'));
  const DEC_29 = day('2026-12-29', run('2026-12-29T06:00', '2026-12-29T06:10'));
  const DEC_22 = day('2026-12-22', run('2026-12-22T06:00', '2026-12-22T06:10'));

  it('are added below with the button', async () => {
    getHistory.mockResolvedValueOnce(page('2026-12-23', DEC_29));
    await open();
    getHistory.mockResolvedValueOnce(page(null, DEC_22));
    await click(strings.showOlder);
    expect(getHistory).toHaveBeenLastCalledWith('2026-12-23');
    expect(dayNames()).toEqual(['יום שלישי 29.12', 'יום שלישי 22.12']);
    expect(screen.queryByRole('button', { name: strings.showOlder })).toBeNull();
  });

  it('can be tried again when loading them fails; the newer days stay', async () => {
    getHistory.mockResolvedValueOnce(page('2026-12-23', DEC_29));
    await open();
    getHistory.mockRejectedValueOnce(new Error('No connection'));
    await click(strings.showOlder);
    expect(screen.getByText(strings.historyNotLoaded)).toBeTruthy();
    expect(dayNames()).toEqual(['יום שלישי 29.12']);
    getHistory.mockResolvedValueOnce(page(null, DEC_22));
    await click(strings.tryAgain);
    expect(dayNames()).toEqual(['יום שלישי 29.12', 'יום שלישי 22.12']);
  });

  describe('when the history changes', () => {
    /** Two pages on screen, scrolled down, with tap 1 open. */
    async function openTwoPages(): Promise<void> {
      const stillOpen = today(run('11:50', null, { id: 500 }));
      getHistory.mockImplementation((before) =>
        Promise.resolve(
          before === undefined ? page('2026-12-23', stillOpen) : page('2026-12-15', DEC_22),
        ),
      );
      await open();
      await receiveOpen(true);
      await click(strings.showOlder);
      expect(rows()[0]?.[1]).toBe('נפתח ב-11:50, עדיין פתוח');
      document.documentElement.scrollTop = 400;
      getHistory.mockClear();
    }

    it('updates the run, and keeps the older days and the scroll position', async () => {
      await openTwoPages();
      const olderRow = screen.getAllByRole('listitem')[1];
      const closed = today(run('11:50', '11:59', { id: 500, closedBy: 'manual' }));
      getHistory.mockImplementation((before) =>
        Promise.resolve(
          before === undefined ? page('2026-12-23', closed) : page('2026-12-15', DEC_22),
        ),
      );

      await receiveOpen(false);
      expect(getHistory).not.toHaveBeenCalled(); // It is not saved yet.
      await historyChanged();

      expect(rows()[0]?.slice(1)).toEqual(['11:50 עד 11:59 (9 דקות)', 'הופעל ידנית', 'נעצר ידנית']);
      expect(dayNames()).toEqual(['היום', 'יום שלישי 22.12']);
      expect(screen.getAllByRole('listitem')[1]).toBe(olderRow); // Not even drawn again.
      expect(document.documentElement.scrollTop).toBe(400);
      // The two pages on screen, and no more.
      expect(getHistory.mock.calls).toEqual([[], ['2026-12-23']]);
    });

    it('keeps everything on screen while it loads', async () => {
      await openTwoPages();
      getHistory.mockReturnValue(new Promise(() => undefined));
      await historyChanged();
      expect(dayNames()).toEqual(['היום', 'יום שלישי 22.12']);
      expect(screen.queryByText(strings.loading)).toBeNull();
    });

    it('does not load again for a report of the device, or a command', async () => {
      await openTwoPages();
      await receiveOpen(true);
      await receiveOpen(false);
      expect(getHistory).not.toHaveBeenCalled();
    });

    it('keeps days that now belong to a later page', async () => {
      // Nothing in the last weeks, so the first page starts in November.
      getHistory.mockResolvedValue(page('2026-10-30', NOV_1));
      await open();
      await receiveOpen(false);
      getHistory.mockImplementation((before) =>
        Promise.resolve(
          before === undefined
            ? page('2026-11-02', today(run('12:00', null)))
            : page('2026-10-30', NOV_1),
        ),
      );
      await historyChanged();
      expect(dayNames()).toEqual(['היום', 'יום ראשון 1.11']);
    });

    it('loads at most twice for a burst of changes, and the last one is included', async () => {
      getHistory.mockResolvedValue(page(null, today(run('06:00', '06:10'))));
      await open();
      await receive();
      getHistory.mockClear();

      // Every answer has what was saved when it was asked for, and arrives 50 ms later.
      const saved: HistoryRun[] = [];
      getHistory.mockImplementation(() => {
        const answer = page(null, today(...saved));
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve(answer);
          }, 50);
        });
      });
      for (let minute = 10; minute < 50; minute++) {
        saved.unshift(run(`08:${String(minute)}`, `08:${String(minute)}:30`));
        await historyChanged();
        await settle(1);
      }
      await settle(200);

      expect(getHistory).toHaveBeenCalledTimes(2);
      expect(rows()).toHaveLength(40);
      expect(rows()[0]?.[1]).toBe('08:49 (פחות מדקה)');
    });

    it('loads again for a later change, also after a load that failed', async () => {
      getHistory.mockResolvedValue(page(null, today(run('06:00', '06:10'))));
      await open();
      await receive();
      getHistory.mockRejectedValue(new Error('No connection'));
      await historyChanged();
      await settle(30_000); // The query's own retries.
      expect(rows()).toHaveLength(1);
      expect(screen.getByText(strings.historyNotLoaded)).toBeTruthy();
      getHistory.mockResolvedValue(page(null, today(run('07:00', '07:10'), run('06:00', '06:10'))));
      await historyChanged();
      expect(rows()).toHaveLength(2);
      expect(screen.queryByText(strings.historyNotLoaded)).toBeNull();
    });

    it.each(['', '#/taps/1'])('loads nothing on the other screens (%j)', async (hash) => {
      await open(hash);
      await receive();
      listTaps.mockClear();
      listSchedules.mockClear();
      await historyChanged();
      expect(getHistory).not.toHaveBeenCalled();
      expect(listTaps).not.toHaveBeenCalled();
      expect(listSchedules).not.toHaveBeenCalled();
    });

    it('does not lose or repeat older days that arrive during the reload', async () => {
      const first = page('2026-12-23', today(run('11:50', null)));
      getHistory.mockResolvedValue(first);
      await open();
      await receiveOpen(true);
      let answerReload: (history: History) => void = () => undefined;
      getHistory.mockImplementation((before) =>
        before === undefined
          ? new Promise((resolve) => (answerReload = resolve))
          : Promise.resolve(page('2026-12-15', DEC_22)),
      );
      await historyChanged();
      await click(strings.showOlder);
      answerReload(first);
      await settle();
      expect(dayNames()).toEqual(['היום', 'יום שלישי 22.12']);
      getHistory.mockClear();
      await click(strings.showOlder);
      expect(getHistory).toHaveBeenCalledWith('2026-12-15');
    });
  });

  it('are still there after SSE reconnects, which also loads again', async () => {
    getHistory.mockResolvedValue(page(null, DEC_29));
    await open();
    await receive();
    getHistory.mockClear();
    act(() => {
      sources.latest.fail();
    });
    await settle(10_000);
    expect(getHistory).not.toHaveBeenCalled();
    await receive();
    expect(getHistory).toHaveBeenCalledTimes(1);
  });
});

describe('the contact with the device', () => {
  const offline = { kind: 'offline', id: 903, at: home('14:20'), untilExact: true } as const;
  const NO_CONTACT = 'אין קשר עם בקר ההשקיה';
  const HAD_NO_CONTACT = 'לא היה קשר עם בקר ההשקיה';

  it.each([
    ['15:05', '14:20 עד 15:05 (45 דקות)'],
    ['15:20', '14:20 עד 15:20 (שעה)'],
    ['15:21', '14:20 עד 15:21 (שעה ודקה אחת)'],
    ['16:25', '14:20 עד 16:25 (שעתיים ו-5 דקות)'],
    ['21:30', '14:20 עד 21:30 (7 שעות ו-10 דקות)'],
    ['2027-01-01T00:30', '14:20 עד 00:30 למחרת (10 שעות ו-10 דקות)'],
    ['2027-01-01T14:50', '14:20 עד 14:50 למחרת (יום)'],
    ['2027-01-02T16:20', '14:20 עד יום שבת 2.1 16:20 (יומיים ושעתיים)'],
    ['2027-01-03T17:20', '14:20 עד יום ראשון 3.1 17:20 (3 ימים ו-3 שעות)'],
  ])('was lost until %s', async (until, expected) => {
    expect(await show({ ...offline, until: home(until) })).toEqual([HAD_NO_CONTACT, expected]);
  });

  it.each([
    ['16:10', 'מ-14:20, הקשר חזר ב-16:10 או לפני כן'],
    ['2027-01-01T06:00', 'מ-14:20, הקשר חזר ב-06:00 למחרת או לפני כן'],
    ['2027-01-02T09:15', 'מ-14:20, הקשר חזר ביום שבת 2.1 09:15 או לפני כן'],
  ])('was lost until %s at the latest', async (until, expected) => {
    const item = { ...offline, until: home(until), untilExact: false };
    expect(await show(item)).toEqual([HAD_NO_CONTACT, expected]);
  });

  it('is still lost', async () => {
    expect(await show({ ...offline, until: null }, { online: false })).toEqual([
      NO_CONTACT,
      'מ-14:20, הקשר עוד לא חזר',
    ]);
  });

  it('was lost, and we lost the server too', async () => {
    await show({ ...offline, until: null }, { online: false });
    act(() => {
      sources.latest.fail();
    });
    expect(rows()[0]).toEqual([HAD_NO_CONTACT, 'מ-14:20, לא ידוע אם הקשר חזר']);
  });

  it.each([
    ['POWER_ON', 'כנראה החשמל לבקר נותק וחזר'],
    ['BROWNOUT', 'החשמל שהגיע לבקר היה חלש מדי'],
    ['WATCHDOG', 'הבקר נתקע והופעל מחדש אוטומטית'],
    ['SOFTWARE', 'הבקר הפעיל את עצמו מחדש'],
    ['OTHER', 'הסיבה לא ידועה'],
  ] as const)('the device restarted because of %s', async (reason, expected) => {
    expect(await show({ kind: 'restarted', id: 904, at: home('09:12'), reason })).toEqual([
      'בקר ההשקיה הופעל מחדש',
      'ב-09:12',
      expected,
    ]);
  });

  it('gets its line when it is saved, a few seconds after the banner', async () => {
    getHistory.mockResolvedValue(page(null, today(run('06:00', '06:10'))));
    await open();
    await receive();
    await receive({ online: false });
    expect(rows()).toHaveLength(1);
    expect(screen.getByText(NO_CONTACT)).toBeTruthy(); // The banner.
    getHistory.mockResolvedValue(
      page(null, today({ ...offline, until: null }, run('06:00', '06:10'))),
    );
    await settle(5_000);
    await historyChanged();
    expect(rows()[0]?.[0]).toBe(NO_CONTACT);
  });
});

describe('short drops', () => {
  const withDrops = (...byHour: { hour: number; count: number }[]): HistoryDay => ({
    ...today(),
    shortDrops: { count: byHour.reduce((sum, { count }) => sum + count, 0), byHour },
  });

  it('are counted, and shown per hour when asked', async () => {
    getHistory.mockResolvedValue(
      page(null, withDrops({ hour: 3, count: 8 }, { hour: 4, count: 14 }, { hour: 23, count: 1 })),
    );
    await open();
    const row = screen.getByRole('listitem');
    expect(row.textContent).toContain('23 ניתוקים קצרים של בקר ההשקיה');
    expect(row.textContent).toContain('כל אחד פחות מ-5 דקות');
    expect(row.textContent).not.toContain('03:00');

    await click(strings.showByHour);
    expect(row.textContent).toContain('03:00 עד 04:008 ניתוקים');
    expect(row.textContent).toContain('04:00 עד 05:0014 ניתוקים');
    expect(row.textContent).toContain('23:00 עד 00:00ניתוק אחד');

    await historyChanged(); // Stays open.
    expect(screen.getByRole('button', { name: strings.hideHours })).toBeTruthy();
    await click(strings.hideHours);
    expect(row.textContent).not.toContain('03:00');
  });

  it('can be only one', async () => {
    getHistory.mockResolvedValue(page(null, withDrops({ hour: 3, count: 1 })));
    await open();
    const { textContent } = screen.getByRole('listitem');
    expect(textContent).toContain('ניתוק קצר אחד של בקר ההשקיה');
    expect(textContent).not.toContain('כל אחד');
  });
});

describe('the filter by tap', () => {
  const restarted = { kind: 'restarted', id: 905, at: home('08:00'), reason: 'OTHER' } as const;
  const DROPS = { count: 2, byHour: [{ hour: 3, count: 2 }] };
  const filter = () => screen.getByRole('combobox', { name: strings.tap });

  async function choose(name: string): Promise<void> {
    fireEvent.mouseDown(filter());
    fireEvent.click(screen.getByRole('option', { name }));
    await settle(1_000); // The menu closes with an animation.
  }

  beforeEach(async () => {
    getHistory.mockResolvedValue(
      page(
        '2026-12-20',
        {
          ...today(run('07:00', '07:10', { tapId: 2 }), restarted, run('06:00', '06:10')),
          shortDrops: DROPS,
        },
        { ...day('2026-12-30', { ...restarted, id: 906 }), shortDrops: DROPS },
        day('2026-12-29', run('2026-12-29T06:00', '2026-12-29T06:10')),
      ),
    );
    await open();
    await receiveOpen(false);
  });

  it('shows all taps at first, also days without any', () => {
    expect(filter().textContent).toBe('כל הברזים');
    expect(dayNames()).toEqual(['היום', 'אתמול', 'יום שלישי 29.12']);
  });

  it('keeps the days of one tap, with restarts but without short drops', async () => {
    await choose('Roses');
    expect(dayNames()).toEqual(['היום']);
    expect(rows().map(([title]) => title)).toEqual(['Roses', 'בקר ההשקיה הופעל מחדש']);
    expect(screen.getByRole('button', { name: strings.showOlder })).toBeTruthy();
    await choose(strings.allTaps);
    expect(dayNames()).toHaveLength(3);
  });

  it('stays when older days are loaded, and when the history changes', async () => {
    await choose('Roses');
    const older = run('2026-12-15T06:00', '2026-12-15T06:10', { tapId: 2 });
    getHistory.mockResolvedValue(page(null, day('2026-12-15', older)));
    await click(strings.showOlder);
    expect(dayNames()).toEqual(['היום', 'יום שלישי 15.12']);
    await historyChanged();
    expect(filter().textContent).toBe('Roses');
  });

  it('says when there is nothing for the tap, and can show older days', async () => {
    getHistory.mockResolvedValue(page('2026-12-20', today(restarted, run('06:00', '06:10'))));
    await historyChanged();
    await choose('Roses');
    expect(screen.getByText('אין מה להציג לברז הזה בימים האלה')).toBeTruthy();
    expect(dayNames()).toEqual([]);
    expect(screen.getByRole('button', { name: strings.showOlder })).toBeTruthy();
  });
});
