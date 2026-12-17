import type { ScheduleResponse } from '@irrigation/contract';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import { useEnableSchedule } from '../queries/use-edits.ts';
import { describeDays, describeStart } from '../schedules/describe.ts';
import { strings } from '../text/strings.ts';
import { formatDayAndTime } from '../time/format.ts';
import { DeleteScheduleDialog } from './DeleteScheduleDialog.tsx';
import { SaveErrorAlert } from './SaveErrorAlert.tsx';
import { ScheduleSheet } from './ScheduleSheet.tsx';

interface ScheduleCardProps {
  readonly schedule: ScheduleResponse;
  /** All schedules of the same tap. */
  readonly schedules: readonly ScheduleResponse[];
  readonly now: Date;
  /** False while the Pi's clock is not synced: the backend then refuses every edit. */
  readonly canEdit: boolean;
}

function describeNextRun({ enabled, nextRunAt }: ScheduleResponse, now: Date): string | undefined {
  if (!enabled) return strings.scheduleDisabled;
  if (nextRunAt === null) return undefined; // The clock is not synced; the banner says so.
  const next = new Date(nextRunAt);
  return next > now ? strings.nextTime(formatDayAndTime(next, now)) : undefined;
}

/** One schedule: a switch that turns it on or off, and buttons to edit and delete it. */
export function ScheduleCard({ schedule, schedules, now, canEdit }: ScheduleCardProps) {
  const [opened, setOpened] = useState<'edit' | 'delete'>();
  const enable = useEnableSchedule(schedule);
  const labelId = useId();
  const close = () => {
    setOpened(undefined);
  };
  return (
    <Card component="li" variant="outlined" sx={{ borderWidth: 2 }}>
      <CardContent
        component="label"
        sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
      >
        <Stack component="span">
          <Typography id={labelId} variant="h6" component="span">
            {describeStart(schedule)}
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
      <CardActions>
        <Button
          aria-describedby={labelId}
          disabled={!canEdit}
          onClick={() => {
            setOpened('edit');
          }}
        >
          {strings.edit}
        </Button>
        <Button
          color="error"
          aria-describedby={labelId}
          disabled={!canEdit}
          onClick={() => {
            setOpened('delete');
          }}
        >
          {strings.delete}
        </Button>
      </CardActions>
      <ScheduleSheet
        open={opened === 'edit'}
        tapId={schedule.tapId}
        schedule={schedule}
        schedules={schedules}
        onClose={close}
      />
      <DeleteScheduleDialog open={opened === 'delete'} schedule={schedule} onClose={close} />
    </Card>
  );
}
