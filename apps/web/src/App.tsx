import { strings } from './text/strings.ts';
import { AppTheme } from './ui/AppTheme.tsx';
import { PageShell } from './ui/PageShell.tsx';

export function App() {
  return (
    <AppTheme>
      <title>{strings.appTitle}</title>
      <PageShell title={strings.appTitle} />
    </AppTheme>
  );
}
