import { DAYS, SCHEDULE_TIMEZONE, type Schedule, type ScheduleTiming } from '@irrigation/contract';
import { DateTime } from 'luxon';

/** One run of a schedule: the window [start, end). */
export interface Occurrence {
  /** Local date (YYYY-MM-DD) on which it starts. With the schedule's id, its key (DESIGN.md §7). */
  readonly date: string;
  readonly start: Date;
  readonly end: Date;
}

/**
 * The moment of a local time. When the clock goes back, a time can happen twice: this is
 * the first one. Luxon alone would choose by the season in which it is asked. When the
 * clock goes forward, a time can be missing: Luxon moves it one hour later.
 */
function localTime(date: string, time: string): DateTime {
  const local = DateTime.fromISO(`${date}T${time}`, { zone: SCHEDULE_TIMEZONE });
  const [first] = local.getPossibleOffsets();
  if (!local.isValid || !first) throw new RangeError(`Invalid local time "${date} ${time}"`);
  return first;
}

/** The local date (YYYY-MM-DD) of this moment, or of a number of days later. */
export function localDate(at: Date, plusDays = 0): string {
  return DateTime.fromJSDate(at, { zone: SCHEDULE_TIMEZONE })
    .plus({ days: plusDays })
    .toFormat('yyyy-MM-dd');
}

/** The occurrence that starts on this local date (YYYY-MM-DD), if the schedule has that day. */
export function occurrenceOn(schedule: ScheduleTiming, date: string): Occurrence | undefined {
  const start = localTime(date, schedule.startTime);
  const day = DAYS[start.weekday % 7]; // Luxon counts from Monday (1) to Sunday (7).
  if (!day || !schedule.days.includes(day)) return undefined;
  // Real seconds, so the taps get the same amount of water when the clock changes.
  const end = start.plus({ seconds: schedule.durationSec });
  return { date, start: start.toJSDate(), end: end.toJSDate() };
}

/** The occurrence whose window contains this moment. It may have started yesterday. */
export function occurrenceAt(schedule: ScheduleTiming, now: Date): Occurrence | undefined {
  return [0, -1]
    .map((days) => occurrenceOn(schedule, localDate(now, days)))
    .find((occurrence) => occurrence && occurrence.start <= now && now < occurrence.end);
}

/** The occurrences that started in the last days and are over, oldest first. */
export function occurrencesEnded(
  schedule: ScheduleTiming,
  now: Date,
  lookBackDays: number,
): Occurrence[] {
  return Array.from({ length: lookBackDays + 1 }, (_, i) => localDate(now, i - lookBackDays))
    .map((date) => occurrenceOn(schedule, date))
    .filter((occurrence) => occurrence !== undefined)
    .filter(({ end }) => end <= now);
}

/**
 * Only these occurrences count (DESIGN.md §7): creating, editing or enabling a schedule in
 * the middle of its window does not start it.
 */
export function isAfterLastChange({ updatedAt }: Schedule, { start }: Occurrence): boolean {
  return start > new Date(updatedAt);
}

/** Two weeks: a weekly schedule may already have run today. */
const LOOK_AHEAD_DAYS = 14;

/** The next start after now, if the schedule is enabled. `isDone` tells which dates already ran. */
export function nextRunAt(
  schedule: Schedule,
  now: Date,
  isDone: (date: string) => boolean,
): Date | undefined {
  if (!schedule.enabled) return undefined;
  for (let days = 0; days <= LOOK_AHEAD_DAYS; days++) {
    const next = occurrenceOn(schedule, localDate(now, days));
    if (!next || next.start <= now || isDone(next.date)) continue;
    if (isAfterLastChange(schedule, next)) return next.start;
  }
  return undefined;
}
