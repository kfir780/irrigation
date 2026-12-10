import { DAYS, SCHEDULE_MAX_DURATION_SEC, type ScheduleTiming } from '@irrigation/contract';
import { Settings } from 'luxon';
import { afterEach, describe, expect, it } from 'vitest';
import { occurrenceAt, occurrenceOn } from './occurrences.js';

const everyDay = (startTime: string, minutes: number): ScheduleTiming => ({
  days: [...DAYS],
  startTime,
  durationSec: minutes * 60,
});
/** Local time with its offset: +02:00 in winter, +03:00 in summer. */
const at = (local: string) => new Date(local);

describe('occurrenceOn', () => {
  it.each([
    ['winter', '2026-12-10', '2026-12-10T04:00:00.000Z', '2026-12-10T04:20:00.000Z'],
    ['summer', '2026-07-10', '2026-07-10T03:00:00.000Z', '2026-07-10T03:20:00.000Z'],
  ])('starts at the local time in %s', (_season, date, start, end) => {
    expect(occurrenceOn(everyDay('06:00', 20), date)).toEqual({
      date,
      start: new Date(start),
      end: new Date(end),
    });
  });

  it.each(DAYS.map((day, index) => [day, `2026-12-${String(6 + index).padStart(2, '0')}`]))(
    'runs on its days only: %s is %s',
    (day, date) => {
      const only = { ...everyDay('06:00', 20), days: DAYS.filter((other) => other === day) };
      const others = { ...everyDay('06:00', 20), days: DAYS.filter((other) => other !== day) };
      expect(occurrenceOn(only, date)?.date).toBe(date);
      expect(occurrenceOn(others, date)).toBeUndefined();
    },
  );

  it.each([
    ['2026-02-30', '06:00'],
    ['tomorrow', '06:00'],
    ['2026-12-10', '25:00'],
  ])('throws for the invalid time %s %s', (date, startTime) => {
    expect(() => occurrenceOn(everyDay(startTime, 20), date)).toThrow(RangeError);
  });
});

describe('occurrenceAt', () => {
  const morning = everyDay('06:00', 20);

  it.each([
    ['2026-12-10T05:59:59.999+02:00', undefined],
    ['2026-12-10T06:00:00.000+02:00', '2026-12-10'],
    ['2026-12-10T06:19:59.999+02:00', '2026-12-10'],
    ['2026-12-10T06:20:00.000+02:00', undefined],
  ])('includes the start and not the end: %s', (now, date) => {
    expect(occurrenceAt(morning, at(now))?.date).toBe(date);
  });

  describe('across midnight', () => {
    // 2026-12-12 is a Saturday.
    const saturday: ScheduleTiming = { days: ['SAT'], startTime: '23:50', durationSec: 1200 };

    it.each([
      ['Saturday 23:55', '2026-12-12T23:55:00+02:00', '2026-12-12'],
      ['Sunday 00:05', '2026-12-13T00:05:00+02:00', '2026-12-12'],
      ['Sunday 00:10', '2026-12-13T00:10:00+02:00', undefined],
      ['Saturday 00:05', '2026-12-12T00:05:00+02:00', undefined],
    ])('keeps the date and day on which it started: %s', (_name, now, date) => {
      expect(occurrenceAt(saturday, at(now))?.date).toBe(date);
    });

    it('works at the end of a year', () => {
      const schedule = everyDay('23:59', SCHEDULE_MAX_DURATION_SEC / 60);
      expect(occurrenceAt(schedule, at('2027-01-01T02:58:59+02:00'))?.date).toBe('2026-12-31');
    });
  });

  it('uses the local date, not the UTC date', () => {
    const now = at('2026-12-10T22:30:00Z'); // 00:30 on the 11th in Israel.
    expect(occurrenceAt(everyDay('00:15', 30), now)?.date).toBe('2026-12-11');
  });
});

/** Every minute of the night, so nothing depends on which moments a test picks. */
function runs(schedule: ScheduleTiming, from: string, to: string) {
  const found = new Map<string, number>();
  for (let now = at(from).getTime(); now < at(to).getTime(); now += 60_000) {
    const occurrence = occurrenceAt(schedule, new Date(now));
    if (!occurrence) continue;
    const key = `${occurrence.date} ${occurrence.start.toISOString()}`;
    found.set(key, (found.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(found);
}

describe('in March, when the clock goes from 02:00 to 03:00', () => {
  const night = (schedule: ScheduleTiming) =>
    runs(schedule, '2027-03-26T00:00:00+02:00', '2027-03-26T12:00:00+03:00');

  it('runs a missing time one hour later, for its full duration', () => {
    // 02:30 becomes 03:30 summer time.
    expect(night(everyDay('02:30', 20))).toEqual({ '2027-03-26 2027-03-26T00:30:00.000Z': 20 });
  });

  it('keeps the full duration of a run that is open during the change', () => {
    expect(night(everyDay('01:30', 60))).toEqual({ '2027-03-26 2027-03-25T23:30:00.000Z': 60 });
  });

  it('runs a later time at the new local time', () => {
    expect(night(everyDay('06:00', 20))).toEqual({ '2027-03-26 2027-03-26T03:00:00.000Z': 20 });
  });
});

describe('in October, when the clock goes from 02:00 back to 01:00', () => {
  const realNow = Settings.now;
  afterEach(() => {
    Settings.now = realNow;
  });
  const night = (schedule: ScheduleTiming) =>
    runs(schedule, '2027-10-31T00:00:00+03:00', '2027-10-31T12:00:00+02:00');

  it.each(['2027-01-15', '2027-07-15'])(
    'runs a repeated time once, the first time, whatever the date of the computer (%s)',
    (today) => {
      Settings.now = () => new Date(today).getTime();
      expect(night(everyDay('01:30', 20))).toEqual({ '2027-10-31 2027-10-30T22:30:00.000Z': 20 });
    },
  );

  it('keeps the full duration of a run that is open during the change', () => {
    expect(night(everyDay('01:30', 60))).toEqual({ '2027-10-31 2027-10-30T22:30:00.000Z': 60 });
  });

  it('runs a later time at the new local time', () => {
    expect(night(everyDay('06:00', 20))).toEqual({ '2027-10-31 2027-10-31T04:00:00.000Z': 20 });
  });
});

it.each(['00:00', '01:30', '02:30', '23:50'])(
  'at %s, runs on every day of a year, and finds each run by its own times',
  (startTime) => {
    const schedule = everyDay(startTime, 20);
    for (let day = 0; day < 365; day++) {
      const date = new Date(Date.UTC(2027, 0, 1 + day)).toISOString().slice(0, 10);
      const occurrence = occurrenceOn(schedule, date);
      if (!occurrence) throw new Error(`No run on ${date}`);
      const { start, end } = occurrence;
      expect(end.getTime() - start.getTime()).toBe(20 * 60_000);
      expect(occurrenceAt(schedule, start)).toEqual(occurrence);
      expect(occurrenceAt(schedule, new Date(start.getTime() - 1))).toBeUndefined();
      expect(occurrenceAt(schedule, new Date(end.getTime() - 1))).toEqual(occurrence);
      expect(occurrenceAt(schedule, end)).toBeUndefined();
    }
  },
);
