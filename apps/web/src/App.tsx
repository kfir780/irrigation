import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { CommandSender } from './commands/command-sender.ts';
import type { LiveConnection } from './live/live-connection.ts';
import { useGarden } from './live/use-garden.ts';
import { QueryApiContext, type QueryApi } from './queries/query-api.ts';
import { useRefreshLists } from './queries/use-lists.ts';
import { useRoute } from './router.ts';
import { strings } from './text/strings.ts';
import type { AppUpdater } from './update/app-updater.ts';
import { useAppUpdate } from './update/use-app-update.ts';
import { AppTheme } from './ui/AppTheme.tsx';
import { HistoryScreen } from './ui/HistoryScreen.tsx';
import { HomeScreen } from './ui/HomeScreen.tsx';
import { TapPage } from './ui/TapPage.tsx';

interface ScreensProps {
  readonly connection: LiveConnection;
  readonly sender: CommandSender;
  readonly updater: Pick<AppUpdater, 'watch'>;
}

export interface AppProps extends ScreensProps {
  readonly queryApi: QueryApi;
  readonly queryClient: QueryClient;
}

/** The live state stays here, so that changing the screen does not reconnect. */
function Screens({ connection, sender, updater }: ScreensProps) {
  const [live, actions] = useGarden(connection, sender);
  const route = useRoute();
  useRefreshLists(live);
  useAppUpdate(updater, live);
  switch (route.screen) {
    case 'home':
      return <HomeScreen live={live} actions={actions} />;
    case 'tap':
      return <TapPage tapId={route.tapId} live={live} />;
    case 'history':
      return <HistoryScreen live={live} />;
  }
}

export function App({ queryApi, queryClient, ...screens }: AppProps) {
  return (
    <AppTheme>
      <title>{strings.appTitle}</title>
      <QueryClientProvider client={queryClient}>
        <QueryApiContext value={queryApi}>
          <Screens {...screens} />
        </QueryApiContext>
      </QueryClientProvider>
    </AppTheme>
  );
}
