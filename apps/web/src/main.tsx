import { EVENTS_URL } from '@irrigation/contract';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiClient } from './api/api-client.ts';
import { App } from './App.tsx';
import { CommandSender } from './commands/command-sender.ts';
import { LiveConnection } from './live/live-connection.ts';
import { createQueryClient } from './queries/query-client.ts';
import { AppUpdater, findBuild } from './update/app-updater.ts';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element in index.html');
}

const connection = new LiveConnection(() => new EventSource(EVENTS_URL));
const api = new ApiClient((...request) => fetch(...request));
const sender = new CommandSender(api);
const queryClient = createQueryClient();
const updater = new AppUpdater(
  (...request) => fetch(...request),
  {
    build: findBuild(document),
    isBusy: () =>
      document.visibilityState !== 'visible' ||
      document.querySelector('[role="dialog"]') !== null ||
      queryClient.isMutating() > 0,
    reload: () => {
      window.location.reload();
    },
  },
  window.sessionStorage,
);

createRoot(rootElement).render(
  <StrictMode>
    <App
      connection={connection}
      sender={sender}
      updater={updater}
      queryApi={api}
      queryClient={queryClient}
    />
  </StrictMode>,
);
