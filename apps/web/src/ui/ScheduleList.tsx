import type { ScheduleResponse, TapId } from '@irrigation/contract';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { strings } from '../text/strings.ts';
import { ScheduleCard } from './ScheduleCard.tsx';
import { ScheduleSheet } from './ScheduleSheet.tsx';

interface ScheduleListProps {
  readonly tapId: TapId;
  /** The schedules of this tap. */
  readonly schedules: readonly ScheduleResponse[];
  readonly now: Date;
  /** False while the Pi's clock is not synced: the backend then refuses every edit. */
  readonly canEdit: boolean;
}

/** The schedules of one tap, by start time, and a button to add one. */
export function ScheduleList({ tapId, schedules, now, canEdit }: ScheduleListProps) {
  const [adding, setAdding] = useState(false);
  const sorted = [...schedules].sort(
    (a, b) => a.startTime.localeCompare(b.startTime) || a.id - b.id,
  );
  return (
    <Stack spacing={2}>
      {schedules.length === 0 ? (
        <Typography>{strings.noSchedules}</Typography>
      ) : (
        <Stack component="ul" spacing={2} sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {sorted.map((schedule) => (
            <ScheduleCard
              key={schedule.id}
              schedule={schedule}
              schedules={schedules}
              now={now}
              canEdit={canEdit}
            />
          ))}
        </Stack>
      )}
      <Button
        variant="contained"
        size="large"
        disabled={!canEdit}
        onClick={() => {
          setAdding(true);
        }}
      >
        {strings.addSchedule}
      </Button>
      <ScheduleSheet
        open={adding}
        tapId={tapId}
        schedule={undefined}
        schedules={schedules}
        onClose={() => {
          setAdding(false);
        }}
      />
    </Stack>
  );
}
