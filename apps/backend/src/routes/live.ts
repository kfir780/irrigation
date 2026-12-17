import { Readable } from 'node:stream';
import { SSE_EVENTS, SSE_PING_INTERVAL_SEC, type SsePing } from '@irrigation/contract';
import type { App } from '../app.js';
import type { LiveEvent, LiveUpdates } from '../services/live.js';
import { EVENTS_URL } from './paths.js';

interface PingEvent {
  readonly event: typeof SSE_EVENTS.ping;
  readonly data: SsePing;
}

/**
 * Sent on every stream at a fixed interval. It keeps a quiet connection alive, reveals one whose
 * browser is gone, and lets the browser notice a connection that died silently.
 */
const PING: PingEvent = { event: SSE_EVENTS.ping, data: {} };
export const PING_INTERVAL_MS = SSE_PING_INTERVAL_SEC * 1000;

function format({ event, data }: LiveEvent | PingEvent): string {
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
  const pings = setInterval(() => {
    write(format(PING));
  }, PING_INTERVAL_MS);
  stream.once('close', () => {
    clearInterval(pings);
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
