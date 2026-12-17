import Stack from '@mui/material/Stack';
import { SYSTEM } from '../commands/command.ts';
import type { LiveState } from '../live/live-reducer.ts';
import type { GardenActions } from '../live/use-garden.ts';
import { useSchedules } from '../queries/use-lists.ts';
import { findNextRun } from '../schedules/next-run.ts';
import { strings } from '../text/strings.ts';
import { useNow } from '../time/use-now.ts';
import { PageShell } from './PageShell.tsx';
import { StatusBanner } from './StatusBanner.tsx';
import { SystemCard } from './SystemCard.tsx';
import { TapCard } from './TapCard.tsx';

interface HomeScreenProps {
  readonly live: LiveState;
  readonly actions: GardenActions;
}

/** What is wrong, if anything, the switch of the whole system, and all taps. */
export function HomeScreen({ live, actions }: HomeScreenProps) {
  const now = useNow();
  const schedules = useSchedules().data ?? [];
  const { system } = live;
  const taps = system?.taps ?? [];
  const current = live.connection === 'live' && system?.online === true;
  return (
    <PageShell title={strings.appTitle}>
      <StatusBanner live={live} />
      {system && (
        <SystemCard
          active={system.active}
          current={current}
          command={live.commands.get(SYSTEM)}
          actions={actions}
        />
      )}
      {taps.length > 0 && (
        <Stack component="ul" spacing={2} sx={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {taps.map((tap) => (
            <TapCard
              key={tap.tapId}
              tap={tap}
              now={now}
              current={current}
              systemActive={system?.active === true}
              nextRun={findNextRun(schedules, tap.tapId, now)}
              command={live.commands.get(tap.tapId)}
              actions={actions}
            />
          ))}
        </Stack>
      )}
    </PageShell>
  );
}
