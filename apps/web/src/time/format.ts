import { SCHEDULE_TIMEZONE, SECONDS_PER_MINUTE } from '@irrigation/contract';

const timeFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: SCHEDULE_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** HH:mm at home, also on a phone that is set to another time zone. */
export function formatTime(date: Date): string {
  return timeFormat.format(date);
}

/**
 * Whole minutes until `end`, at least 1. Rounded to the nearest, not up: a phone clock a few
 * seconds behind the Pi's would otherwise show 13 minutes right after opening a tap for 12.
 */
export function minutesUntil(end: Date, now: Date): number {
  const minutes = (end.getTime() - now.getTime()) / (SECONDS_PER_MINUTE * 1000);
  return Math.max(1, Math.round(minutes));
}
