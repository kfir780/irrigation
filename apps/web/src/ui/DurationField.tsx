import { SECONDS_PER_MINUTE } from '@irrigation/contract';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { strings } from '../text/strings.ts';

const PRESET_MINUTES = [5, 10, 15, 30, 60];

interface DurationFieldProps {
  /** Whole minutes, as typed. */
  readonly minutes: string;
  readonly maxSec: number;
  readonly invalid: boolean;
  readonly onChange: (minutes: string) => void;
}

/** Asks for a number of minutes: common values as buttons, and a field for any other. */
export function DurationField({ minutes, maxSec, invalid, onChange }: DurationFieldProps) {
  return (
    <>
      <ToggleButtonGroup
        exclusive
        fullWidth
        color="primary"
        aria-label={strings.minutes}
        value={Number(minutes)}
        onChange={(_event, preset: number | null) => {
          if (preset !== null) onChange(String(preset));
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
          onChange(event.target.value.trim());
        }}
        error={invalid}
        helperText={strings.minutesRange(maxSec / SECONDS_PER_MINUTE)}
        slotProps={{ htmlInput: { inputMode: 'numeric' } }}
      />
    </>
  );
}
