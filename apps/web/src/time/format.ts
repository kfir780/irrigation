import { SCHEDULE_TIMEZONE, SECONDS_PER_MINUTE } from '@irrigation/contract';
import { strings } from '../text/strings.ts';

const timeFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: SCHEDULE_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const weekdayFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: SCHEDULE_TIMEZONE,
  weekday: 'long',
});
const dateFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: SCHEDULE_TIMEZONE,
  day: 'numeric',
  month: 'numeric',
});
/** YYYY-MM-DD */
const isoDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: SCHEDULE_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Calendar days at home, so that a day of 23 or 25 hours also counts as one. */
function daysBetween(from: Date, to: Date): number {
  const dayNumber = (date: Date) => Date.parse(isoDateFormat.format(date)) / MS_PER_DAY;
  return dayNumber(to) - dayNumber(from);
}

/** HH:mm at home, also on a phone that is set to another time zone. */
export function formatTime(date: Date): string {
  return timeFormat.format(date);
}

/** A coming time in words: today, tomorrow, a weekday, or from a week ahead also the date. */
export function formatDayAndTime(date: Date, now: Date): string {
  const days = daysBetween(now, date);
  const time = formatTime(date);
  if (days <= 0) return `${strings.today} ${time}`;
  if (days === 1) return `${strings.tomorrow} ${time}`;
  const weekday = weekdayFormat.format(date);
  return days < 7 ? `${weekday} ${time}` : `${weekday} ${dateFormat.format(date)} ${time}`;
}

/**
 * Whole minutes until `end`, at least 1. Rounded to the nearest, not up: a phone clock a few
 * seconds behind the Pi's would otherwise show 13 minutes right after opening a tap for 12.
 */
export function minutesUntil(end: Date, now: Date): number {
  const minutes = (end.getTime() - now.getTime()) / (SECONDS_PER_MINUTE * 1000);
  return Math.max(1, Math.round(minutes));
}
