import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import { SYSTEM } from '../commands/command.ts';
import type { LiveState } from '../live/live-reducer.ts';
import type { GardenActions } from '../live/use-garden.ts';
import { useSchedules } from '../queries/use-lists.ts';
import { HISTORY_HREF } from '../router.ts';
import { findNextRun } from '../schedules/next-run.ts';
import { strings } from '../text/strings.ts';
import { useNow } from '../time/use-now.ts';
import { FailureAlert } from './FailureAlert.tsx';
import { PageShell } from './PageShell.tsx';
import { StatusBanner } from './StatusBanner.tsx';
import { SystemSwitch } from './SystemSwitch.tsx';
import { TapCard } from './TapCard.tsx';

interface HomeScreenProps {
  readonly live: LiveState;
  readonly actions: GardenActions;
}

/** The switch of the whole system in the header, what is wrong, if anything, and all taps. */
export function HomeScreen({ live, actions }: HomeScreenProps) {
  const now = useNow();
  const schedules = useSchedules().data ?? [];
  const { system } = live;
  const taps = system?.taps ?? [];
  const systemCommand = live.commands.get(SYSTEM);
  const current = live.connection === 'live' && system?.online === true;
  return (
    <PageShell
      title={strings.appTitle}
      side={
        system && (
          <SystemSwitch
            active={system.active}
            current={current}
            command={systemCommand}
            actions={actions}
          />
        )
      }
    >
      <StatusBanner live={live} />
      {systemCommand?.failure && (
        <Box sx={{ marginBlockEnd: 2 }}>
          <FailureAlert
            command={systemCommand}
            onHide={() => {
              actions.hideFailure(SYSTEM);
            }}
          />
        </Box>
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
      <Button fullWidth variant="outlined" href={HISTORY_HREF} sx={{ marginBlockStart: 2 }}>
        {strings.toHistory}
      </Button>
    </PageShell>
  );
}
