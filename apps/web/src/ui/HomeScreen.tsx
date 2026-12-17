import Stack from '@mui/material/Stack';
import type { LiveState } from '../live/live-reducer.ts';
import type { TapActions } from '../live/use-garden.ts';
import { strings } from '../text/strings.ts';
import { useNow } from '../time/use-now.ts';
import { PageShell } from './PageShell.tsx';
import { StatusBanner } from './StatusBanner.tsx';
import { TapCard } from './TapCard.tsx';

interface HomeScreenProps {
  readonly live: LiveState;
  readonly actions: TapActions;
}

/** What is wrong, if anything, and all taps. */
export function HomeScreen({ live, actions }: HomeScreenProps) {
  const now = useNow();
  const taps = live.system?.taps ?? [];
  const current = live.connection === 'live' && live.system?.online === true;
  return (
    <PageShell title={strings.appTitle}>
      <StatusBanner live={live} />
      {taps.length > 0 && (
        <Stack component="ul" spacing={2} sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {taps.map((tap) => (
            <TapCard
              key={tap.tapId}
              tap={tap}
              now={now}
              current={current}
              systemActive={live.system?.active === true}
              command={live.commands.get(tap.tapId)}
              actions={actions}
            />
          ))}
        </Stack>
      )}
    </PageShell>
  );
}
