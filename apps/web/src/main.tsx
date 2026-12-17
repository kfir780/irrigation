import { EVENTS_URL } from '@irrigation/contract';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { LiveConnection } from './live/live-connection.ts';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element in index.html');
}

const connection = new LiveConnection(() => new EventSource(EVENTS_URL));

createRoot(rootElement).render(
  <StrictMode>
    <App connection={connection} />
  </StrictMode>,
);
