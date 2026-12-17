import { DAYS, SECONDS_PER_MINUTE, type ScheduleTiming } from '@irrigation/contract';
import { strings } from '../text/strings.ts';

export function describeDays(days: ScheduleTiming['days']): string {
  if (days.length === DAYS.length) return strings.everyDay;
  return DAYS.filter((day) => days.includes(day))
    .map((day) => strings.shortDays[day])
    .join(', ');
}

export function describeStart({ startTime, durationSec }: ScheduleTiming): string {
  return strings.startAndDuration(startTime, durationSec / SECONDS_PER_MINUTE);
}
