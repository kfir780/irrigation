import type { LiveConnection } from './live/live-connection.ts';
import { useLiveState } from './live/use-live-state.ts';
import { strings } from './text/strings.ts';
import { AppTheme } from './ui/AppTheme.tsx';
import { HomeScreen } from './ui/HomeScreen.tsx';

export function App({ connection }: { readonly connection: LiveConnection }) {
  const live = useLiveState(connection);
  return (
    <AppTheme>
      <title>{strings.appTitle}</title>
      <HomeScreen live={live} />
    </AppTheme>
  );
}
