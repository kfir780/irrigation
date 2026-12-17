import {
  DAYS,
  findOverlap,
  SCHEDULE_MAX_DURATION_SEC,
  scheduleDurationSecSchema,
  scheduleInputSchema,
  SECONDS_PER_MINUTE,
  type Day,
  type ScheduleResponse,
  type TapId,
} from '@irrigation/contract';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { useId, useState } from 'react';
import { useSaveSchedule } from '../queries/use-edits.ts';
import { describeDays, describeStart } from '../schedules/describe.ts';
import { strings } from '../text/strings.ts';
import { toSeconds } from '../time/duration.ts';
import { BottomSheet } from './BottomSheet.tsx';
import { DurationField } from './DurationField.tsx';
import { SaveErrorAlert } from './SaveErrorAlert.tsx';

const DEFAULT_MINUTES = '10';
const DEFAULT_START_TIME = '06:00';

interface ScheduleFormProps {
  readonly tapId: TapId;
  /** The schedule to edit. Undefined: a new one. */
  readonly schedule: ScheduleResponse | undefined;
  /** All schedules of this tap. The saved one must not overlap any of the others. */
  readonly schedules: readonly ScheduleResponse[];
  readonly titleId: string;
  readonly onClose: () => void;
}

interface ScheduleSheetProps extends Omit<ScheduleFormProps, 'titleId'> {
  readonly open: boolean;
}

function ScheduleForm({ tapId, schedule, schedules, titleId, onClose }: ScheduleFormProps) {
  const [days, setDays] = useState<readonly Day[]>(schedule?.days ?? []);
  const [startTime, setStartTime] = useState(schedule?.startTime ?? DEFAULT_START_TIME);
  const [minutes, setMinutes] = useState(
    schedule ? String(schedule.durationSec / SECONDS_PER_MINUTE) : DEFAULT_MINUTES,
  );
  const save = useSaveSchedule(tapId, schedule?.id);
  const durationSec = toSeconds(minutes);
  const input = scheduleInputSchema.safeParse({
    days,
    startTime,
    durationSec,
    enabled: schedule?.enabled ?? true,
  }).data;
  // A new schedule is already in the list while the sheet closes.
  const ownId = schedule?.id ?? save.data?.id;
  const overlap =
    input && findOverlap(input, schedules, ownId === undefined ? {} : { excludeId: ownId });
  const canSave = input !== undefined && !overlap && !save.isPending && !save.isSuccess;
  return (
    <Stack
      component="form"
      noValidate
      spacing={2}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) save.mutate(input, { onSuccess: onClose });
      }}
    >
      <Typography id={titleId} variant="h6" component="h2">
        {schedule ? strings.editScheduleTitle : strings.newScheduleTitle}
      </Typography>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography>{strings.chooseDays}</Typography>
        <Button
          disabled={days.length === DAYS.length}
          onClick={() => {
            setDays(DAYS);
          }}
        >
          {strings.chooseAllDays}
        </Button>
      </Stack>
      <ToggleButtonGroup
        fullWidth
        color="primary"
        aria-label={strings.chooseDays}
        value={days}
        onChange={(_event, chosen: Day[]) => {
          setDays(DAYS.filter((day) => chosen.includes(day)));
        }}
      >
        {DAYS.map((day) => (
          <ToggleButton
            key={day}
            value={day}
            aria-label={strings.dayName(strings.shortDays[day])}
            sx={{ fontSize: '1.125rem' }}
          >
            {strings.shortDays[day]}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <TextField
        type="time"
        label={strings.startTime}
        value={startTime}
        onChange={(event) => {
          setStartTime(event.target.value);
        }}
        error={startTime === ''}
        slotProps={{ inputLabel: { shrink: true } }}
      />
      <Typography>{strings.howLong}</Typography>
      <DurationField
        minutes={minutes}
        maxSec={SCHEDULE_MAX_DURATION_SEC}
        invalid={!scheduleDurationSecSchema.safeParse(durationSec).success}
        onChange={setMinutes}
      />
      {overlap && (
        <Alert severity="warning">
          {strings.overlaps(describeStart(overlap), describeDays(overlap.days))}
        </Alert>
      )}
      <SaveErrorAlert error={save.error} onHide={save.reset} />
      <Button type="submit" variant="contained" size="large" disabled={!canSave}>
        {save.isPending ? strings.saving : strings.save}
      </Button>
      <Button size="large" onClick={onClose}>
        {strings.cancel}
      </Button>
    </Stack>
  );
}

/** Creates a schedule, or edits one. */
export function ScheduleSheet({ open, ...form }: ScheduleSheetProps) {
  const titleId = useId();
  return (
    <BottomSheet open={open} titleId={titleId} onClose={form.onClose}>
      <ScheduleForm {...form} titleId={titleId} />
    </BottomSheet>
  );
}
