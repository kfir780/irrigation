import type { ScheduleResponse } from '@irrigation/contract';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import { useId } from 'react';
import { useDeleteSchedule } from '../queries/use-edits.ts';
import { describeDays, describeStart } from '../schedules/describe.ts';
import { strings } from '../text/strings.ts';
import { SaveErrorAlert } from './SaveErrorAlert.tsx';

interface DeleteScheduleDialogProps {
  readonly open: boolean;
  readonly schedule: ScheduleResponse;
  readonly onClose: () => void;
}

/** Asks before deleting. Once deleted, it disappears together with the schedule's card. */
export function DeleteScheduleDialog({ open, schedule, onClose }: DeleteScheduleDialogProps) {
  const remove = useDeleteSchedule(schedule);
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby={titleId}>
      <DialogTitle id={titleId}>{strings.deleteScheduleTitle}</DialogTitle>
      <DialogContent>
        <DialogContentText color="textPrimary">
          {describeStart(schedule)} ({describeDays(schedule.days)})
        </DialogContentText>
        <DialogContentText>{strings.deleteScheduleWarning}</DialogContentText>
        <SaveErrorAlert error={remove.error} onHide={remove.reset} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{strings.cancel}</Button>
        <Button
          variant="contained"
          color="error"
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate();
          }}
        >
          {remove.isPending ? strings.deleting : strings.delete}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
