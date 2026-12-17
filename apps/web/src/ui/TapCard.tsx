import { SECONDS_PER_MINUTE, type SseTapState } from '@irrigation/contract';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import type { Command } from '../commands/command.ts';
import type { GardenActions } from '../live/use-garden.ts';
import { tapHref } from '../router.ts';
import type { NextRun } from '../schedules/next-run.ts';
import { strings } from '../text/strings.ts';
import { formatDayAndTime, formatTime, minutesUntil } from '../time/format.ts';
import { FailureAlert } from './FailureAlert.tsx';
import { RenameTap } from './RenameTap.tsx';
import { WaterSheet } from './WaterSheet.tsx';

interface TapCardProps {
  readonly tap: SseTapState;
  readonly now: Date;
  /** False: this is the last known state, and the tap may have changed since. */
  readonly current: boolean;
  readonly systemActive: boolean;
  readonly nextRun: NextRun | undefined;
  /** The latest command for this tap, if it still waits or failed. */
  readonly command: Command | undefined;
  readonly actions: GardenActions;
}

function describeState({ tap, now, current }: TapCardProps): string {
  if (!tap.open) return strings.tapClosed;
  if (tap.endsAt === undefined) return current ? strings.wateringUpdating : strings.watering;
  const end = new Date(tap.endsAt);
  return strings.wateringUntil(formatTime(end), minutesUntil(end, now));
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
          actions.send({ target: tap.tapId, action: 'close' });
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
 * One tap, as the ESP32 last reported it, with one main button: water or stop. A list item: use
 * it inside a list.
 */
export function TapCard(props: TapCardProps) {
  const { tap, now, current, systemActive, nextRun, command, actions } = props;
  const [choosing, setChoosing] = useState(false);
  const nameId = useId();
  const opacity = current ? 1 : 0.7;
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
      <CardContent>
        <Stack direction="row" sx={{ alignItems: 'center' }}>
          <Typography
            id={nameId}
            variant="h6"
            component="h2"
            sx={{ fontSize: '1.4rem', overflowWrap: 'anywhere', minWidth: 0, opacity }}
          >
            {/* A name can be in Hebrew or English; bdi keeps it from mixing up the text around it. */}
            <bdi>{tap.name}</bdi>
          </Typography>
          {/* Not faded: a tap can also be renamed while the ESP32 is offline. The margins keep the
              large touch area from making the row higher and the gap wider. */}
          <Box sx={{ flexShrink: 0, marginBlock: -1.5, marginInlineStart: -0.5 }}>
            <RenameTap tapId={tap.tapId} name={tap.name} nameId={nameId} />
          </Box>
        </Stack>
        <Box sx={{ opacity }}>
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
          {/* While the system is off, the next run would be skipped. */}
          {nextRun && systemActive && (
            <Typography variant="body2" color="textSecondary">
              {strings.nextRun(
                formatDayAndTime(nextRun.at, now),
                nextRun.durationSec / SECONDS_PER_MINUTE,
              )}
            </Typography>
          )}
        </Box>
      </CardContent>
      <FailureAlert
        command={command}
        onHide={() => {
          actions.hideFailure(tap.tapId);
        }}
      />
      <CardActions sx={{ padding: 2, paddingBlockStart: command?.failure ? 2 : 0 }}>
        <TapButton
          card={props}
          onWater={() => {
            setChoosing(true);
          }}
        />
        <Button href={tapHref(tap.tapId)} aria-describedby={nameId} sx={{ flexShrink: 0 }}>
          {strings.toSchedules}
        </Button>
      </CardActions>
      <WaterSheet
        open={choosing}
        tapName={tap.name}
        canWater={current && systemActive && !tap.open}
        onCancel={closeSheet}
        onStart={(durationSec) => {
          closeSheet();
          actions.send({ target: tap.tapId, action: 'open', durationSec });
        }}
      />
    </Card>
  );
}
