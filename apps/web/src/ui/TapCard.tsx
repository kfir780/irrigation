import type { SseTapState } from '@irrigation/contract';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import type { CommandFailure, TapCommand } from '../commands/tap-command.ts';
import type { TapActions } from '../live/use-garden.ts';
import { strings } from '../text/strings.ts';
import { formatTime, minutesUntil } from '../time/format.ts';
import { WaterSheet } from './WaterSheet.tsx';

interface TapCardProps {
  readonly tap: SseTapState;
  readonly now: Date;
  /** False: this is the last known state, and the tap may have changed since. */
  readonly current: boolean;
  readonly systemActive: boolean;
  /** The latest command for this tap, if it still waits or failed. */
  readonly command: TapCommand | undefined;
  readonly actions: TapActions;
}

function describeState({ tap, now, current }: TapCardProps): string {
  if (!tap.open) return strings.tapClosed;
  if (tap.endsAt === undefined) return current ? strings.wateringUpdating : strings.watering;
  const end = new Date(tap.endsAt);
  return strings.wateringUntil(formatTime(end), minutesUntil(end, now));
}

function describeFailure(action: TapCommand['action'], failure: CommandFailure): string {
  switch (failure.kind) {
    case 'error':
      return `${strings.failed(action)} ${strings.errors[failure.code]}`;
    case 'rejected':
      return `${strings.failed(action)} ${strings.rejections[failure.reason]}`;
    case 'no-answer':
      return `${strings.mayHaveFailed(action)} ${strings.noAnswer}`;
    case 'not-confirmed':
      return `${strings.mayHaveFailed(action)} ${strings.notConfirmed}`;
  }
}

function TapButton({
  card,
  onWater,
}: {
  readonly card: TapCardProps;
  readonly onWater: () => void;
}) {
  const { tap, current, systemActive, command, actions } = card;
  if (command && !command.failure) {
    return (
      <Button fullWidth variant="outlined" disabled>
        {command.action === 'open' ? strings.tapOpening : strings.tapClosing}
      </Button>
    );
  }
  if (tap.open) {
    return (
      <Button
        fullWidth
        variant="outlined"
        disabled={!current}
        onClick={() => {
          actions.send({ tapId: tap.tapId, action: 'close' });
        }}
      >
        {strings.stop}
      </Button>
    );
  }
  return (
    <Button fullWidth variant="contained" disabled={!current || !systemActive} onClick={onWater}>
      {strings.water}
    </Button>
  );
}

/**
 * One tap, as the ESP32 last reported it, with one button: water or stop. A list item: use it
 * inside a list.
 */
export function TapCard(props: TapCardProps) {
  const { tap, current, systemActive, command, actions } = props;
  const [choosing, setChoosing] = useState(false);
  const nameId = useId();
  const closeSheet = () => {
    setChoosing(false);
  };
  return (
    <Card
      component="li"
      variant="outlined"
      aria-labelledby={nameId}
      sx={{ borderWidth: 2, borderColor: tap.open ? 'primary.main' : 'divider' }}
    >
      <CardContent sx={{ opacity: current ? 1 : 0.7 }}>
        <Typography id={nameId} variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
          {/* A name can be in Hebrew or English; bdi keeps it from mixing up the text around it. */}
          <bdi>{tap.name}</bdi>
        </Typography>
        <Typography
          sx={{
            color: tap.open ? 'primary.main' : 'text.secondary',
            fontWeight: tap.open ? 'bold' : 'normal',
          }}
        >
          {describeState(props)}
        </Typography>
        {tap.open && tap.source && (
          <Typography variant="body2" color="textSecondary">
            {tap.source === 'schedule' ? strings.openedBySchedule : strings.openedManually}
          </Typography>
        )}
      </CardContent>
      {command?.failure && (
        <Alert
          severity="error"
          closeText={strings.hide}
          onClose={() => {
            actions.hideFailure(tap.tapId);
          }}
        >
          {describeFailure(command.action, command.failure)}
        </Alert>
      )}
      <CardActions sx={{ padding: 2, paddingBlockStart: command?.failure ? 2 : 0 }}>
        <TapButton
          card={props}
          onWater={() => {
            setChoosing(true);
          }}
        />
      </CardActions>
      <WaterSheet
        open={choosing}
        tapName={tap.name}
        canWater={current && systemActive && !tap.open}
        onCancel={closeSheet}
        onStart={(durationSec) => {
          closeSheet();
          actions.send({ tapId: tap.tapId, action: 'open', durationSec });
        }}
      />
    </Card>
  );
}
