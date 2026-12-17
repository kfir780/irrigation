import { DAYS, SECONDS_PER_MINUTE, type ScheduleResponse } from '@irrigation/contract';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useId } from 'react';
import { useEnableSchedule } from '../queries/use-edits.ts';
import { strings } from '../text/strings.ts';
import { formatDayAndTime } from '../time/format.ts';
import { SaveErrorAlert } from './SaveErrorAlert.tsx';

interface ScheduleCardProps {
  readonly schedule: ScheduleResponse;
  readonly now: Date;
  /** False while the Pi's clock is not synced: the backend then refuses every edit. */
  readonly canEdit: boolean;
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

/** One schedule, with a switch that turns it on or off. */
export function ScheduleCard({ schedule, now, canEdit }: ScheduleCardProps) {
  const enable = useEnableSchedule(schedule);
  const labelId = useId();
  return (
    <Card component="li" variant="outlined" sx={{ borderWidth: 2 }}>
      <CardContent
        component="label"
        sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
      >
        <Stack component="span">
          <Typography id={labelId} variant="h6" component="span">
            {strings.startAndDuration(
              schedule.startTime,
              schedule.durationSec / SECONDS_PER_MINUTE,
            )}
          </Typography>
          <Typography component="span">{describeDays(schedule.days)}</Typography>
          <Typography component="span" color="textSecondary">
            {describeNextRun(schedule, now)}
          </Typography>
        </Stack>
        <Switch
          checked={schedule.enabled}
          disabled={!canEdit || enable.isPending}
          slotProps={{ input: { 'aria-labelledby': labelId } }}
          onChange={() => {
            enable.mutate(!schedule.enabled);
          }}
        />
      </CardContent>
      <SaveErrorAlert error={enable.error} onHide={enable.reset} />
    </Card>
  );
}
