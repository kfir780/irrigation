import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import SvgIcon from '@mui/material/SvgIcon';
import Tooltip from '@mui/material/Tooltip';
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

/** A clock with an arrow back. The tooltip is also the link's name for screen readers. */
function HistoryLink() {
  return (
    <Tooltip title={strings.history}>
      <IconButton color="inherit" href={HISTORY_HREF}>
        <SvgIcon>
          <path d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6a7 7 0 1 1 2.06 4.94l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z" />
        </SvgIcon>
      </IconButton>
    </Tooltip>
  );
}

/** The history and the switch of the whole system in the header, what is wrong, if anything, and all taps. */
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
        <Stack direction="row" sx={{ alignItems: 'center' }}>
          <HistoryLink />
          {system && (
            <SystemSwitch
              active={system.active}
              current={current}
              command={systemCommand}
              actions={actions}
            />
          )}
        </Stack>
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
    </PageShell>
  );
}
