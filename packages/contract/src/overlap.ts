import {
  DAYS,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
  SECONDS_PER_MINUTE,
  START_TIME_PATTERN,
} from './constants.js';
import type { ScheduleInput } from './schedule.js';

/** The timing fields of a schedule, as validated by scheduleInputSchema. */
export type ScheduleTiming = Pick<ScheduleInput, 'days' | 'startTime' | 'durationSec'>;

/** Half-open range [start, end) in minutes since Sunday 00:00 (DESIGN.md §6). */
export interface WeekRange {
  readonly start: number;
  readonly end: number;
}

/** Minutes since midnight for an `HH:mm` string. */
export function startTimeToMinutes(startTime: string): number {
  const match = START_TIME_PATTERN.exec(startTime);
  if (!match) {
    throw new RangeError(`Invalid startTime "${startTime}", expected HH:mm`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Week ranges of every occurrence of a schedule. A range that runs past the end
 * of the week (Saturday into Sunday) is split into two ranges.
 *
 * Expects a validated schedule: durationSec is a whole number of minutes and at
 * most one day, so a range wraps at most once.
 */
export function toWeekRanges(schedule: ScheduleTiming): WeekRange[] {
  const { durationSec } = schedule;
  if (
    !Number.isInteger(durationSec) ||
    durationSec <= 0 ||
    durationSec % SECONDS_PER_MINUTE !== 0 ||
    durationSec > MINUTES_PER_DAY * SECONDS_PER_MINUTE
  ) {
    throw new RangeError(
      `Invalid durationSec ${String(durationSec)}: expected whole minutes, at most one day`,
    );
  }
  const durationMin = durationSec / SECONDS_PER_MINUTE;
  const startMin = startTimeToMinutes(schedule.startTime);

  return schedule.days.flatMap((day) => {
    const start = DAYS.indexOf(day) * MINUTES_PER_DAY + startMin;
    const end = start + durationMin;
    if (end <= MINUTES_PER_WEEK) {
      return [{ start, end }];
    }
    return [
      { start, end: MINUTES_PER_WEEK },
      { start: 0, end: end - MINUTES_PER_WEEK },
    ];
  });
}

/** Half-open ranges intersect; touching ranges (a.end === b.start) do not. */
export function rangesIntersect(a: WeekRange, b: WeekRange): boolean {
  return a.start < b.end && b.start < a.end;
}

export function schedulesOverlap(a: ScheduleTiming, b: ScheduleTiming): boolean {
  const rangesB = toWeekRanges(b);
  return toWeekRanges(a).some((ra) => rangesB.some((rb) => rangesIntersect(ra, rb)));
}

/**
 * First schedule in `existing` that overlaps `candidate`, or undefined.
 * Pass the same tap's schedules, enabled and disabled alike (DESIGN.md §2).
 * On update, pass `excludeId` so the schedule is not compared with itself.
 */
export function findOverlap<T extends ScheduleTiming & { readonly id: number }>(
  candidate: ScheduleTiming,
  existing: readonly T[],
  options: { readonly excludeId?: number } = {},
): T | undefined {
  return existing.find(
    (other) => other.id !== options.excludeId && schedulesOverlap(candidate, other),
  );
}
