import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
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

/** White when on: the theme's own color cannot be seen on the header, which has the same one. */
const HeaderSwitch = styled(Switch)(({ theme }) => ({
  '& .MuiSwitch-switchBase': {
    color: theme.palette.grey[400],
    '&.Mui-checked, &.Mui-checked.Mui-disabled': { color: theme.palette.common.white },
    '&.Mui-checked + .MuiSwitch-track': {
      backgroundColor: theme.palette.common.white,
      opacity: 0.5,
    },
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
