import { describe, expect, it } from 'vitest';
import {
  DAYS,
  type Day,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
  SCHEDULE_MAX_DURATION_SEC,
} from './constants.js';
import {
  findOverlap,
  rangesIntersect,
  schedulesOverlap,
  type ScheduleTiming,
  startTimeToMinutes,
  toWeekRanges,
} from './overlap.js';

/** Schedule timing with the duration given in minutes, for readable tests. */
function timing(days: Day[], startTime: string, minutes: number): ScheduleTiming {
  return { days, startTime, durationSec: minutes * 60 };
}

function stored(id: number, days: Day[], startTime: string, minutes: number, enabled = true) {
  return { id, enabled, ...timing(days, startTime, minutes) };
}

const MON = 1 * MINUTES_PER_DAY;
const TUE = 2 * MINUTES_PER_DAY;
const SAT = 6 * MINUTES_PER_DAY;

describe('startTimeToMinutes', () => {
  it('converts HH:mm to minutes since midnight', () => {
    expect(startTimeToMinutes('00:00')).toBe(0);
    expect(startTimeToMinutes('06:30')).toBe(390);
    expect(startTimeToMinutes('23:59')).toBe(1439);
  });

  it.each(['24:00', '7:00', '12:60', '', 'ab:cd', '12:5'])('rejects %j', (value) => {
    expect(() => startTimeToMinutes(value)).toThrow(RangeError);
  });
});

describe('toWeekRanges', () => {
  it('places Sunday 00:00 at the start of the week', () => {
    expect(toWeekRanges(timing(['SUN'], '00:00', 10))).toEqual([{ start: 0, end: 10 }]);
  });

  it('gives one range per day', () => {
    expect(toWeekRanges(timing(['MON', 'TUE'], '06:00', 30))).toEqual([
      { start: MON + 360, end: MON + 390 },
      { start: TUE + 360, end: TUE + 390 },
    ]);
  });

  it('keeps a midnight crossing inside the week as one range', () => {
    expect(toWeekRanges(timing(['MON'], '23:30', 60))).toEqual([
      { start: MON + 1410, end: MON + 1470 },
    ]);
  });

  it('splits a Saturday-into-Sunday range at the week end', () => {
    expect(toWeekRanges(timing(['SAT'], '23:50', 20))).toEqual([
      { start: 10070, end: MINUTES_PER_WEEK },
      { start: 0, end: 10 },
    ]);
  });

  it('does not add an empty range when a schedule ends exactly at the week end', () => {
    expect(toWeekRanges(timing(['SAT'], '23:50', 10))).toEqual([
      { start: 10070, end: MINUTES_PER_WEEK },
    ]);
  });

  it('handles the last minute of the week', () => {
    expect(toWeekRanges(timing(['SAT'], '23:59', 1))).toEqual([
      { start: SAT + 1439, end: MINUTES_PER_WEEK },
    ]);
  });

  it.each([0, -60, 90, 59.5, MINUTES_PER_DAY * 60 + 60])(
    'rejects durationSec %d (not whole minutes in 1 minute..1 day)',
    (durationSec) => {
      expect(() => toWeekRanges({ days: ['MON'], startTime: '06:00', durationSec })).toThrow(
        RangeError,
      );
    },
  );
});

describe('rangesIntersect', () => {
  it('treats ranges as half-open: touching ranges do not intersect', () => {
    expect(rangesIntersect({ start: 0, end: 10 }, { start: 10, end: 20 })).toBe(false);
    expect(rangesIntersect({ start: 10, end: 20 }, { start: 0, end: 10 })).toBe(false);
  });

  it('detects partial overlap, containment and equality', () => {
    expect(rangesIntersect({ start: 0, end: 11 }, { start: 10, end: 20 })).toBe(true);
    expect(rangesIntersect({ start: 0, end: 100 }, { start: 10, end: 20 })).toBe(true);
    expect(rangesIntersect({ start: 10, end: 20 }, { start: 0, end: 100 })).toBe(true);
    expect(rangesIntersect({ start: 5, end: 6 }, { start: 5, end: 6 })).toBe(true);
  });
});

describe('schedulesOverlap', () => {
  it('detects overlap on the same day', () => {
    expect(schedulesOverlap(timing(['MON'], '06:00', 30), timing(['MON'], '06:29', 10))).toBe(true);
  });

  it('allows back-to-back schedules on the same day', () => {
    expect(schedulesOverlap(timing(['MON'], '06:00', 30), timing(['MON'], '06:30', 10))).toBe(
      false,
    );
    expect(schedulesOverlap(timing(['MON'], '06:30', 10), timing(['MON'], '06:00', 30))).toBe(
      false,
    );
  });

  it('allows the same time on different days', () => {
    expect(schedulesOverlap(timing(['MON'], '06:00', 30), timing(['TUE'], '06:00', 30))).toBe(
      false,
    );
  });

  it('detects overlap across midnight', () => {
    // Mon 23:30 + 60 min runs to Tue 00:30.
    expect(schedulesOverlap(timing(['MON'], '23:30', 60), timing(['TUE'], '00:15', 10))).toBe(true);
  });

  it('allows a schedule that starts when a midnight crossing ends', () => {
    expect(schedulesOverlap(timing(['MON'], '23:30', 60), timing(['TUE'], '00:30', 10))).toBe(
      false,
    );
  });

  it('detects overlap across the week wrap (Saturday into Sunday)', () => {
    // Sat 23:50 + 20 min runs to Sun 00:10.
    expect(schedulesOverlap(timing(['SAT'], '23:50', 20), timing(['SUN'], '00:05', 10))).toBe(true);
    expect(schedulesOverlap(timing(['SUN'], '00:05', 10), timing(['SAT'], '23:50', 20))).toBe(true);
  });

  it('allows a Sunday schedule that starts when the week wrap ends', () => {
    expect(schedulesOverlap(timing(['SAT'], '23:50', 20), timing(['SUN'], '00:10', 10))).toBe(
      false,
    );
  });

  it('detects two schedules that both wrap the week', () => {
    expect(schedulesOverlap(timing(['SAT'], '23:00', 120), timing(['SAT'], '23:59', 1))).toBe(true);
  });

  it('detects overlap on one shared day among several', () => {
    expect(
      schedulesOverlap(
        timing(['SUN', 'TUE', 'THU'], '06:00', 30),
        timing(['MON', 'THU', 'SAT'], '06:15', 30),
      ),
    ).toBe(true);
  });

  it('detects containment and identical schedules', () => {
    expect(schedulesOverlap(timing(['MON'], '06:00', 180), timing(['MON'], '07:00', 10))).toBe(
      true,
    );
    expect(schedulesOverlap(timing(['MON'], '06:00', 30), timing(['MON'], '06:00', 30))).toBe(true);
  });

  it('detects a midnight crossing that overlaps the next day of the other schedule', () => {
    // Fri 22:00 + 180 min runs to Sat 01:00, overlapping Sat 00:30.
    expect(schedulesOverlap(timing(['FRI'], '22:00', 180), timing(['SAT'], '00:30', 10))).toBe(
      true,
    );
  });
});

describe('findOverlap', () => {
  const existing = [
    stored(1, ['MON'], '06:00', 30),
    stored(2, ['MON'], '07:00', 30),
    stored(3, ['SAT'], '23:50', 20),
  ];

  it('returns undefined when nothing overlaps', () => {
    expect(findOverlap(timing(['MON'], '06:30', 30), existing)).toBeUndefined();
    const none: typeof existing = [];
    expect(findOverlap(timing(['MON'], '06:00', 30), none)).toBeUndefined();
  });

  it('returns the conflicting schedule', () => {
    expect(findOverlap(timing(['SUN'], '00:00', 5), existing)).toBe(existing[2]);
  });

  it('returns the first conflict in input order when several overlap', () => {
    expect(findOverlap(timing(['MON'], '05:00', 180), existing)).toBe(existing[0]);
  });

  it('includes disabled schedules, so re-enabling never fails', () => {
    const disabled = [stored(7, ['MON'], '06:00', 30, false)];
    expect(findOverlap(timing(['MON'], '06:10', 10), disabled)).toBe(disabled[0]);
  });

  it('skips the schedule itself on update via excludeId', () => {
    // Moving schedule 1 by 10 minutes overlaps only its own old slot.
    expect(findOverlap(timing(['MON'], '06:10', 30), existing, { excludeId: 1 })).toBeUndefined();
    // excludeId only skips that one id.
    expect(findOverlap(timing(['MON'], '06:10', 60), existing, { excludeId: 1 })).toBe(existing[1]);
  });
});

describe('overlap matches a minute-by-minute reference', () => {
  /** Deterministic PRNG (mulberry32), so the test is reproducible. */
  function prng(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const MAX_MINUTES = SCHEDULE_MAX_DURATION_SEC / 60;
  const GRID_DURATIONS = [1, 10, 30, 60, 120, MAX_MINUTES];

  function pick<T>(random: () => number, values: readonly T[]): T {
    const value = values[Math.floor(random() * values.length)];
    if (value === undefined) throw new Error('pick from empty list');
    return value;
  }

  /**
   * Random schedule biased towards the interesting cases: half the start times
   * fall within 2 hours of midnight (so ranges cross midnight and the week wrap),
   * the rest on a 30-minute grid, and durations come mostly from a grid, so
   * exactly touching and overlapping pairs are common.
   */
  function randomTiming(random: () => number): ScheduleTiming {
    const chosen = DAYS.filter(() => random() < 0.3);
    const days = chosen.length > 0 ? chosen : [pick(random, DAYS)];
    const minute =
      random() < 0.5
        ? (MINUTES_PER_DAY - 120 + Math.floor(random() * 240)) % MINUTES_PER_DAY
        : 30 * Math.floor(random() * (MINUTES_PER_DAY / 30));
    const startTime = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const minutes =
      random() < 0.7 ? pick(random, GRID_DURATIONS) : 1 + Math.floor(random() * MAX_MINUTES);
    return timing(days, startTime, minutes);
  }

  /** Every minute of the week a schedule occupies, wrapping at the week end. */
  function occupiedMinutes(schedule: ScheduleTiming): Set<number> {
    const minutes = new Set<number>();
    const start = startTimeToMinutes(schedule.startTime);
    for (const day of schedule.days) {
      for (let m = 0; m < schedule.durationSec / 60; m += 1) {
        minutes.add((DAYS.indexOf(day) * MINUTES_PER_DAY + start + m) % MINUTES_PER_WEEK);
      }
    }
    return minutes;
  }

  it('agrees on 20,000 random schedule pairs', () => {
    const random = prng(20261206);
    let overlapping = 0;
    let touching = 0;
    for (let i = 0; i < 20_000; i += 1) {
      const a = randomTiming(random);
      const other = randomTiming(random);
      // Half the pairs share their days, so same-day overlaps and touches are common.
      const b = random() < 0.5 ? { ...other, days: a.days } : other;
      const occupiedA = occupiedMinutes(a);
      const occupiedB = [...occupiedMinutes(b)];
      const expected = occupiedB.some((m) => occupiedA.has(m));
      if (expected) {
        overlapping += 1;
      } else if (
        occupiedB.some(
          (m) =>
            occupiedA.has((m + 1) % MINUTES_PER_WEEK) ||
            occupiedA.has((m - 1 + MINUTES_PER_WEEK) % MINUTES_PER_WEEK),
        )
      ) {
        touching += 1;
      }
      expect(schedulesOverlap(a, b), JSON.stringify({ a, b })).toBe(expected);
      expect(schedulesOverlap(b, a), JSON.stringify({ b, a })).toBe(expected);
    }
    // Guard the generator: both outcomes and the back-to-back boundary must be well covered.
    expect(overlapping).toBeGreaterThan(1000);
    expect(overlapping).toBeLessThan(4000);
    expect(touching).toBeGreaterThan(100);
  });

  it('covers every minute of a schedule exactly once in its ranges', () => {
    const random = prng(42);
    for (let i = 0; i < 500; i += 1) {
      const schedule = randomTiming(random);
      const total = toWeekRanges(schedule).reduce((sum, r) => sum + (r.end - r.start), 0);
      expect(total).toBe((schedule.days.length * schedule.durationSec) / 60);
    }
  });
});
