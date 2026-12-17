import {
  MANUAL_MAX_DURATION_SEC,
  openTapBodySchema,
  SECONDS_PER_MINUTE,
} from '@irrigation/contract';
import Button from '@mui/material/Button';
import Drawer from '@mui/material/Drawer';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import { strings } from '../text/strings.ts';

const PRESET_MINUTES = [5, 10, 15, 30, 60];
const DEFAULT_MINUTES = 10;
const MAX_MINUTES = MANUAL_MAX_DURATION_SEC / SECONDS_PER_MINUTE;

interface WaterFormProps {
  readonly tapName: string;
  readonly titleId: string;
  /** False: something changed while the sheet was open, so the tap cannot be opened now. */
  readonly canWater: boolean;
  readonly onStart: (durationSec: number) => void;
  readonly onCancel: () => void;
}

interface WaterSheetProps extends Omit<WaterFormProps, 'titleId'> {
  readonly open: boolean;
}

/** Undefined if the text is not a duration that the backend accepts. */
function toDurationSec(minutesText: string): number | undefined {
  if (!/^\d+$/.test(minutesText)) return undefined;
  const durationSec = Number(minutesText) * SECONDS_PER_MINUTE;
  return openTapBodySchema.safeParse({ durationSec }).data?.durationSec;
}

function WaterForm({ tapName, titleId, canWater, onStart, onCancel }: WaterFormProps) {
  const [minutes, setMinutes] = useState(String(DEFAULT_MINUTES));
  const durationSec = toDurationSec(minutes);
  return (
    <Stack
      component="form"
      noValidate
      spacing={2}
      sx={{ padding: 2, width: '100%', maxWidth: 'sm', marginInline: 'auto' }}
      onSubmit={(event) => {
        event.preventDefault();
        if (canWater && durationSec !== undefined) onStart(durationSec);
      }}
    >
      <Typography id={titleId} variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
        {strings.howLong} <bdi>{tapName}</bdi>
      </Typography>
      <ToggleButtonGroup
        exclusive
        fullWidth
        color="primary"
        aria-label={strings.minutes}
        value={Number(minutes)}
        onChange={(_event, preset: number | null) => {
          if (preset !== null) setMinutes(String(preset));
        }}
      >
        {PRESET_MINUTES.map((preset) => (
          <ToggleButton key={preset} value={preset} sx={{ fontSize: '1.125rem' }}>
            {preset}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <TextField
        label={strings.minutes}
        value={minutes}
        onChange={(event) => {
          setMinutes(event.target.value.trim());
        }}
        error={durationSec === undefined}
        helperText={strings.minutesRange(MAX_MINUTES)}
        slotProps={{ htmlInput: { inputMode: 'numeric' } }}
      />
      {!canWater && <Typography role="status">{strings.cannotWaterNow}</Typography>}
      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={!canWater || durationSec === undefined}
      >
        {strings.startWatering}
      </Button>
      <Button size="large" onClick={onCancel}>
        {strings.cancel}
      </Button>
    </Stack>
  );
}

/** Asks how long to water, at the bottom of the screen. It starts fresh each time it opens. */
export function WaterSheet({ open, ...form }: WaterSheetProps) {
  const titleId = useId();
  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={form.onCancel}
      slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId } }}
    >
      <WaterForm {...form} titleId={titleId} />
    </Drawer>
  );
}
