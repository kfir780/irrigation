import { DAYS, SCHEDULE_TIMEZONE, type ScheduleTiming } from '@irrigation/contract';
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
  const today = DateTime.fromJSDate(now, { zone: SCHEDULE_TIMEZONE });
  return [today, today.minus({ days: 1 })]
    .map((day) => occurrenceOn(schedule, day.toFormat('yyyy-MM-dd')))
    .find((occurrence) => occurrence && occurrence.start <= now && now < occurrence.end);
}
