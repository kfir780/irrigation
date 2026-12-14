import { once } from 'node:events';
import { SSE_EVENTS } from '@irrigation/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LiveEvent, LiveSubscriber } from '../services/live.js';
import { openStream } from './live.js';

const EVENT: LiveEvent = {
  event: SSE_EVENTS.state,
  data: { online: true, active: true, clockSynced: true, taps: [] },
};

let subscriber: LiveSubscriber | undefined;
let unsubscribed: boolean;
const live = {
  subscribe(next: LiveSubscriber) {
    subscriber = next;
    return () => {
      unsubscribed = true;
    };
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  subscriber = undefined;
  unsubscribed = false;
});
afterEach(() => {
  vi.useRealTimers();
});

it('closes the stream of a browser that stopped reading, once its buffer is full', async () => {
  const stream = openStream(live);
  const closed = once(stream, 'close');
  expect(vi.getTimerCount()).toBe(1); // The heartbeat.

  // Nobody reads this stream, so nothing drains it: it fills at its own buffer size,
  // the same on every platform and in every run.
  let sent = 0;
  let bufferedBeforeLast = 0;
  while (!stream.destroyed && sent < 10_000) {
    bufferedBeforeLast = stream.readableLength;
    subscriber?.(EVENT);
    sent++;
  }

  expect(stream.destroyed).toBe(true);
  expect(sent).toBeGreaterThan(1);
  // Not before the buffer was full: the event that closed it was the one that filled it.
  expect(bufferedBeforeLast).toBeLessThan(stream.readableHighWaterMark);
  await closed;
  expect(vi.getTimerCount()).toBe(0);
  expect(unsubscribed).toBe(true);
});

it('keeps the stream of a browser that reads', () => {
  const stream = openStream(live);
  const received: string[] = [];
  stream.on('data', (chunk: Buffer) => received.push(chunk.toString()));
  stream.read(0); // Start flowing now, not on the next tick.

  // Far more than the buffer holds; each event is read as it is sent.
  const events = Math.ceil(stream.readableHighWaterMark / 10);
  for (let i = 0; i < events; i++) subscriber?.(EVENT);

  expect(stream.destroyed).toBe(false);
  expect(received.join('').split('\n\n').length - 1).toBe(events);
});
