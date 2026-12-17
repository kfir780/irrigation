import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useId } from 'react';
import { strings } from '../text/strings.ts';

interface TimeFieldProps {
  /** HH:mm */
  readonly time: string;
  readonly onChange: (time: string) => void;
}

interface NumberSelectProps {
  readonly label: string;
  readonly value: string;
  readonly count: number;
  readonly onChange: (value: string) => void;
}

/** Chooses from 00 up to `count`, with the phone's own list. */
function NumberSelect({ label, value, count, onChange }: NumberSelectProps) {
  return (
    <TextField
      select
      fullWidth
      dir="rtl"
      label={label}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      slotProps={{ select: { native: true } }}
    >
      {Array.from({ length: count }, (_, index) => String(index).padStart(2, '0')).map((number) => (
        <option key={number}>{number}</option>
      ))}
    </TextField>
  );
}

/**
 * Asks for a time of day, always in 24 hours. Not the browser's own time field: that one shows
 * AM and PM if the phone is set to them.
 */
export function TimeField({ time, onChange }: TimeFieldProps) {
  const labelId = useId();
  const [hour = '00', minute = '00'] = time.split(':');
  return (
    <>
      <Typography id={labelId}>{strings.startTime}</Typography>
      {/* The hour is on the left, in Hebrew too. Inside, each field is like all others. */}
      <Stack
        role="group"
        aria-labelledby={labelId}
        dir="ltr"
        direction="row"
        sx={{ alignItems: 'center', gap: 1 }}
      >
        <NumberSelect
          label={strings.hour}
          value={hour}
          count={24}
          onChange={(value) => {
            onChange(`${value}:${minute}`);
          }}
        />
        <span>:</span>
        <NumberSelect
          label={strings.minute}
          value={minute}
          count={60}
          onChange={(value) => {
            onChange(`${hour}:${value}`);
          }}
        />
      </Stack>
    </>
  );
}
