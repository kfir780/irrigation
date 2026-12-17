import type { CommandSender } from './commands/command-sender.ts';
import type { LiveConnection } from './live/live-connection.ts';
import { useGarden } from './live/use-garden.ts';
import { strings } from './text/strings.ts';
import { AppTheme } from './ui/AppTheme.tsx';
import { HomeScreen } from './ui/HomeScreen.tsx';

interface AppProps {
  readonly connection: LiveConnection;
  readonly sender: CommandSender;
}

export function App({ connection, sender }: AppProps) {
  const [live, actions] = useGarden(connection, sender);
  return (
    <AppTheme>
      <title>{strings.appTitle}</title>
      <HomeScreen live={live} actions={actions} />
    </AppTheme>
  );
}
