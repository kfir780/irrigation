import type { History, Tap, TapId } from '@irrigation/contract';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useLayoutEffect } from 'react';
import { isTapItem } from '../history/describe.ts';
import type { LiveState } from '../live/live-reducer.ts';
import { useHistory, useOlderHistory } from '../queries/use-history.ts';
import { useTaps } from '../queries/use-lists.ts';
import { HOME_HREF } from '../router.ts';
import { strings } from '../text/strings.ts';
import { useNow } from '../time/use-now.ts';
import { HistoryDayCard } from './HistoryDayCard.tsx';
import { PageShell } from './PageShell.tsx';
import { StatusBanner } from './StatusBanner.tsx';

function NotLoaded({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <Alert
      severity="error"
      action={
        <Button color="inherit" onClick={onRetry}>
          {strings.tryAgain}
        </Button>
      }
    >
      {strings.historyNotLoaded}
    </Alert>
  );
}

/** The button for older days, or why there is none. */
function OlderDays({ nextBefore }: { readonly nextBefore: string | null }) {
  const older = useOlderHistory();
  if (nextBefore === null) {
    return (
      <Typography color="textSecondary" sx={{ textAlign: 'center' }}>
        {strings.noOlderDays}
      </Typography>
    );
  }
  const load = () => {
    older.mutate(nextBefore);
  };
  if (older.isError) return <NotLoaded onRetry={load} />;
  return (
    <Button variant="outlined" size="large" disabled={older.isPending} onClick={load}>
      {older.isPending ? strings.loading : strings.showOlder}
    </Button>
  );
}

interface DaysProps {
  readonly history: History;
  /** Undefined while they load. */
  readonly taps: readonly Tap[] | undefined;
  readonly live: LiveState;
}

function Days({ history, taps, live }: DaysProps) {
  const now = useNow();
  const reported = live.system?.taps;
  const tapName = (tapId: TapId): string =>
    reported?.find((tap) => tap.tapId === tapId)?.name ??
    taps?.find(({ id }) => id === tapId)?.name ??
    strings.tapNumber(tapId);

  if (history.days.length === 0) return <Typography>{strings.noHistory}</Typography>;
  const days = history.days
    .map(({ date, items }) => ({ date, items: items.filter(isTapItem) }))
    .filter(({ items }) => items.length > 0);
  return (
    <>
      {days.length === 0 && <Typography>{strings.noRunsInTheseDays}</Typography>}
      {days.map(({ date, items }) => (
        <HistoryDayCard
          key={date}
          date={date}
          items={items}
          now={now}
          tapName={tapName}
          current={live.connection === 'live' && live.system?.online === true}
        />
      ))}
      <OlderDays nextBefore={history.nextBefore} />
    </>
  );
}

/** When each tap was open, and which runs did not happen, newest first. */
export function HistoryScreen({ live }: { readonly live: LiveState }) {
  const history = useHistory(live);
  const taps = useTaps().data; // Here, so that they load together with the history.

  // A new screen starts at the top, however far the home screen was scrolled.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
  }, []);

  return (
    <PageShell
      title={strings.history}
      side={
        <Button color="inherit" variant="outlined" href={HOME_HREF}>
          {strings.back}
        </Button>
      }
    >
      <StatusBanner live={live} />
      <Stack spacing={2}>
        {/* After a failed reload the last days stay, but they may be outdated. */}
        {history.isError && <NotLoaded onRetry={() => void history.refetch()} />}
        {history.data && <Days history={history.data} taps={taps} live={live} />}
        {history.isPending && <Typography role="status">{strings.loading}</Typography>}
      </Stack>
    </PageShell>
  );
}
