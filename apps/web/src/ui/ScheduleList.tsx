import { DAYS, SECONDS_PER_MINUTE, type ScheduleResponse } from '@irrigation/contract';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { strings } from '../text/strings.ts';
import { formatDayAndTime } from '../time/format.ts';

interface ScheduleListProps {
  readonly schedules: readonly ScheduleResponse[];
  readonly now: Date;
}

function describeDays(days: ScheduleResponse['days']): string {
  if (days.length === DAYS.length) return strings.everyDay;
  return DAYS.filter((day) => days.includes(day))
    .map((day) => strings.shortDays[day])
    .join(', ');
}

function describeNextRun({ enabled, nextRunAt }: ScheduleResponse, now: Date): string | undefined {
  if (!enabled) return strings.scheduleDisabled;
  if (nextRunAt === null) return undefined; // The clock is not synced; the banner says so.
  const next = new Date(nextRunAt);
  return next > now ? strings.nextTime(formatDayAndTime(next, now)) : undefined;
}

/** The schedules of one tap, by start time. */
export function ScheduleList({ schedules, now }: ScheduleListProps) {
  if (schedules.length === 0) return <Typography>{strings.noSchedules}</Typography>;
  const sorted = [...schedules].sort(
    (a, b) => a.startTime.localeCompare(b.startTime) || a.id - b.id,
  );
  return (
    <Stack component="ul" spacing={2} sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {sorted.map((schedule) => (
        <Card key={schedule.id} component="li" variant="outlined" sx={{ borderWidth: 2 }}>
          <CardContent>
            <Typography variant="h6" component="p">
              {strings.startAndDuration(
                schedule.startTime,
                schedule.durationSec / SECONDS_PER_MINUTE,
              )}
            </Typography>
            <Typography>{describeDays(schedule.days)}</Typography>
            <Typography color="textSecondary">{describeNextRun(schedule, now)}</Typography>
          </CardContent>
        </Card>
      ))}
    </Stack>
  );
}
