import { MANUAL_MAX_DURATION_SEC, openTapBodySchema } from '@irrigation/contract';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import { strings } from '../text/strings.ts';
import { toSeconds } from '../time/duration.ts';
import { BottomSheet } from './BottomSheet.tsx';
import { DurationField } from './DurationField.tsx';

const DEFAULT_MINUTES = '10';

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

function WaterForm({ tapName, titleId, canWater, onStart, onCancel }: WaterFormProps) {
  const [minutes, setMinutes] = useState(DEFAULT_MINUTES);
  const durationSec = openTapBodySchema.safeParse({ durationSec: toSeconds(minutes) }).data
    ?.durationSec;
  return (
    <Stack
      component="form"
      noValidate
      spacing={2}
      onSubmit={(event) => {
        event.preventDefault();
        if (canWater && durationSec !== undefined) onStart(durationSec);
      }}
    >
      <Typography id={titleId} variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
        {strings.howLong} <bdi>{tapName}</bdi>
      </Typography>
      <DurationField
        minutes={minutes}
        maxSec={MANUAL_MAX_DURATION_SEC}
        invalid={durationSec === undefined}
        onChange={setMinutes}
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

/** Asks how long to water. */
export function WaterSheet({ open, ...form }: WaterSheetProps) {
  const titleId = useId();
  return (
    <BottomSheet open={open} titleId={titleId} onClose={form.onCancel}>
      <WaterForm {...form} titleId={titleId} />
    </BottomSheet>
  );
}
