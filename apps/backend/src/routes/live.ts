import { Readable } from 'node:stream';
import type { App } from '../app.js';
import type { LiveEvent, LiveUpdates } from '../services/live.js';
import { EVENTS_URL } from './paths.js';

/** Keeps a quiet connection alive, and reveals one whose browser is gone. */
export const HEARTBEAT_MS = 30_000;

function format({ event, data }: LiveEvent): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** One browser's SSE stream. Exported for tests, which pass a fake `subscribe`. */
export function openStream(live: Pick<LiveUpdates, 'subscribe'>): Readable {
  const stream = new Readable({
    read() {
      // Nothing to fetch: the updates are pushed when they happen.
    },
  });
  // A full buffer means the browser stopped reading. It reconnects and gets the full state.
  const write = (text: string): void => {
    if (!stream.push(text)) stream.destroy();
  };

  const unsubscribe = live.subscribe((event) => {
    write(format(event));
  });
  const heartbeat = setInterval(() => {
    write(': ping\n\n');
  }, HEARTBEAT_MS);
  stream.once('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
  return stream;
}

export function registerLiveRoutes(app: App, live: LiveUpdates): void {
  const streams = new Set<Readable>();

  // These responses never end by themselves, so app.close() would wait for them forever.
  app.addHook('preClose', (done) => {
    for (const stream of streams) stream.destroy();
    done();
  });

  // No HEAD route: it would open a stream that nobody reads or closes.
  app.get(EVENTS_URL, { exposeHeadRoute: false }, (_request, reply) => {
    const stream = openStream(live);
    streams.add(stream);
    stream.once('close', () => streams.delete(stream));
    return reply
      .header('content-type', 'text/event-stream')
      .header('cache-control', 'no-cache')
      .send(stream);
  });
}
