import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import { SYSTEM, type Command } from '../commands/command.ts';
import type { GardenActions } from '../live/use-garden.ts';
import { strings } from '../text/strings.ts';
import { FailureAlert } from './FailureAlert.tsx';

interface SystemCardProps {
  readonly active: boolean;
  /** False: this is the last known state, and it may have changed since. */
  readonly current: boolean;
  /** The latest command for the system, if it still waits or failed. */
  readonly command: Command | undefined;
  readonly actions: GardenActions;
}

function describeState({ active, command }: SystemCardProps): string {
  if (command && !command.failure) {
    return command.action === 'activate' ? strings.systemActivating : strings.systemDeactivating;
  }
  return active ? strings.systemOn : strings.systemOff;
}

/** Turns the whole system on or off. The switch moves only once the ESP32 reports the change. */
export function SystemCard(props: SystemCardProps) {
  const { active, current, command, actions } = props;
  const [confirming, setConfirming] = useState(false);
  const labelId = useId();
  const stateId = useId();
  const titleId = useId();
  const waiting = command !== undefined && !command.failure;
  const closeDialog = () => {
    setConfirming(false);
  };
  return (
    <Card variant="outlined" sx={{ borderWidth: 2, marginBlockEnd: 2 }}>
      <Stack
        component="label"
        direction="row"
        sx={{
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingInline: 2,
          paddingBlock: 1,
          opacity: current ? 1 : 0.7,
        }}
      >
        <span>
          <Typography id={labelId} component="span" sx={{ display: 'block', fontWeight: 'bold' }}>
            {strings.system}
          </Typography>
          <Typography id={stateId} component="span" color="textSecondary">
            {describeState(props)}
          </Typography>
        </span>
        <Switch
          checked={active}
          disabled={!current || waiting}
          slotProps={{ input: { 'aria-labelledby': labelId, 'aria-describedby': stateId } }}
          onChange={() => {
            if (active) setConfirming(true);
            else actions.send({ target: SYSTEM, action: 'activate' });
          }}
        />
      </Stack>
      <FailureAlert
        command={command}
        onHide={() => {
          actions.hideFailure(SYSTEM);
        }}
      />
      <Dialog open={confirming} onClose={closeDialog} aria-labelledby={titleId}>
        <DialogTitle id={titleId}>{strings.deactivateTitle}</DialogTitle>
        <DialogContent>
          <DialogContentText>{strings.deactivateWarning}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog}>{strings.cancel}</Button>
          <Button
            variant="contained"
            color="error"
            disabled={!current}
            onClick={() => {
              closeDialog();
              actions.send({ target: SYSTEM, action: 'deactivate' });
            }}
          >
            {strings.deactivate}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
