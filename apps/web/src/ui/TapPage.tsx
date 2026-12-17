import type { TapId } from '@irrigation/contract';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useLayoutEffect } from 'react';
import type { LiveState } from '../live/live-reducer.ts';
import { useSchedules, useTaps } from '../queries/use-lists.ts';
import { HOME_HREF } from '../router.ts';
import { strings } from '../text/strings.ts';
import { useNow } from '../time/use-now.ts';
import { PageShell } from './PageShell.tsx';
import { ScheduleList } from './ScheduleList.tsx';
import { StatusBanner } from './StatusBanner.tsx';

interface TapPageProps {
  readonly tapId: TapId;
  readonly live: LiveState;
}

interface TapSchedulesProps {
  readonly tapId: TapId;
  readonly canEdit: boolean;
}

function TapSchedules({ tapId, canEdit }: TapSchedulesProps) {
  const now = useNow();
  const taps = useTaps();
  const schedules = useSchedules();
  if (taps.data && !taps.data.some(({ id }) => id === tapId)) {
    return <Alert severity="error">{strings.errors.UNKNOWN_TAP}</Alert>;
  }
  // After a failed reload we still have the last list, which is better than an error.
  if (schedules.data) {
    return (
      <ScheduleList
        tapId={tapId}
        schedules={schedules.data.filter((one) => one.tapId === tapId)}
        now={now}
        canEdit={canEdit}
      />
    );
  }
  if (schedules.isError) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" onClick={() => void schedules.refetch()}>
            {strings.tryAgain}
          </Button>
        }
      >
        {strings.schedulesNotLoaded}
      </Alert>
    );
  }
  return <Typography role="status">{strings.loading}</Typography>;
}

/** The schedules of one tap. They can also be edited while the ESP32 is offline. */
export function TapPage({ tapId, live }: TapPageProps) {
  const taps = useTaps();
  const name =
    live.system?.taps.find((tap) => tap.tapId === tapId)?.name ??
    taps.data?.find(({ id }) => id === tapId)?.name;

  // A new screen starts at the top, however far the home screen was scrolled.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
  }, [tapId]);

  return (
    <PageShell
      title={name ?? strings.tap}
      side={
        <Button color="inherit" variant="outlined" href={HOME_HREF}>
          {strings.back}
        </Button>
      }
    >
      <StatusBanner live={live} />
      <Typography variant="h6" component="h2" gutterBottom>
        {strings.schedules}
      </Typography>
      <TapSchedules tapId={tapId} canEdit={live.system?.clockSynced !== false} />
    </PageShell>
  );
}
