import type { ScheduleResponse } from '@irrigation/contract';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { strings } from '../text/strings.ts';
import { ScheduleCard } from './ScheduleCard.tsx';

interface ScheduleListProps {
  readonly schedules: readonly ScheduleResponse[];
  readonly now: Date;
  readonly canEdit: boolean;
}

/** The schedules of one tap, by start time. */
export function ScheduleList({ schedules, now, canEdit }: ScheduleListProps) {
  if (schedules.length === 0) return <Typography>{strings.noSchedules}</Typography>;
  const sorted = [...schedules].sort(
    (a, b) => a.startTime.localeCompare(b.startTime) || a.id - b.id,
  );
  return (
    <Stack component="ul" spacing={2} sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {sorted.map((schedule) => (
        <ScheduleCard key={schedule.id} schedule={schedule} now={now} canEdit={canEdit} />
      ))}
    </Stack>
  );
}
