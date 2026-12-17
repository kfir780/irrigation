import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import { green } from '@mui/material/colors';
import { styled } from '@mui/material/styles';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import { SYSTEM, type Command } from '../commands/command.ts';
import type { GardenActions } from '../live/use-garden.ts';
import { strings } from '../text/strings.ts';

interface SystemSwitchProps {
  readonly active: boolean;
  /** False: this is the last known state, and it may have changed since. */
  readonly current: boolean;
  /** The latest command for the system, if it still waits or failed. */
  readonly command: Command | undefined;
  readonly actions: GardenActions;
}

/** Bright green when on, red when off, with a white outline: the header is dark green. */
const HeaderSwitch = styled(Switch)(({ theme }) => ({
  '& .MuiSwitch-switchBase': {
    '&, &.Mui-checked, &.Mui-disabled': { color: theme.palette.common.white },
    '& + .MuiSwitch-track, &.Mui-disabled + .MuiSwitch-track': {
      backgroundColor: theme.palette.error.main,
      outline: `1px solid ${theme.palette.common.white}`,
      opacity: 1,
    },
    '&.Mui-checked + .MuiSwitch-track': { backgroundColor: green.A400, opacity: 1 },
  },
}));

function describeState({ active, command }: SystemSwitchProps): string {
  if (command && !command.failure) {
    return command.action === 'activate' ? strings.systemActivating : strings.systemDeactivating;
  }
  return active ? strings.systemOn : strings.systemOff;
}

/**
 * Turns the whole system on or off, in the header. The switch moves only once the ESP32 reports
 * the change.
 */
export function SystemSwitch(props: SystemSwitchProps) {
  const { active, current, command, actions } = props;
  const [confirming, setConfirming] = useState(false);
  const stateId = useId();
  const titleId = useId();
  const waiting = command !== undefined && !command.failure;
  const closeDialog = () => {
    setConfirming(false);
  };
  return (
    <>
      <Stack
        component="label"
        sx={{
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: 48,
          minHeight: 48,
          opacity: current ? 1 : 0.7,
        }}
      >
        <HeaderSwitch
          size="small"
          checked={active}
          disabled={!current || waiting}
          slotProps={{ input: { 'aria-label': strings.system, 'aria-describedby': stateId } }}
          onChange={() => {
            if (active) setConfirming(true);
            else actions.send({ target: SYSTEM, action: 'activate' });
          }}
        />
        <Typography id={stateId} component="span" variant="caption" sx={{ lineHeight: 1.3 }}>
          {describeState(props)}
        </Typography>
      </Stack>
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
    </>
  );
}
