import { EVENTS_URL } from '@irrigation/contract';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiClient } from './api/api-client.ts';
import { App } from './App.tsx';
import { CommandSender } from './commands/command-sender.ts';
import { LiveConnection } from './live/live-connection.ts';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element in index.html');
}

const connection = new LiveConnection(() => new EventSource(EVENTS_URL));
const sender = new CommandSender(new ApiClient((...request) => fetch(...request)));

createRoot(rootElement).render(
  <StrictMode>
    <App connection={connection} sender={sender} />
  </StrictMode>,
);
