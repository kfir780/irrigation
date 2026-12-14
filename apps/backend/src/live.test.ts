import { getDefaultHighWaterMark } from 'node:stream';
import {
  commandAcceptedSchema,
  SSE_EVENTS,
  sseCommandRejectedSchema,
  sseStateSchema,
  TOPICS,
  type SseState,
} from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOCK_CHECK_INTERVAL_MS } from './clock-sync.js';
import { EventRepository } from './repositories/events.js';
import { HEARTBEAT_MS } from './routes/live.js';
import { BOOT } from './testing/fake-transport.js';
import { buildTestApi } from './testing/test-api.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');
const commandId = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';

let api: ReturnType<typeof buildTestApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  api = buildTestApi({ now: () => NOW });
});
afterEach(async () => {
  await api.app.close();
  vi.useRealTimers();
});

/**
 * Waits until the assertion passes: streams pass data on when the event loop gets to it,
 * which takes longer on a busy machine. Note: with fake timers, each retry also moves the
 * fake clock forward by `interval`.
 */
const until = (assertion: () => void) => vi.waitFor(assertion, { timeout: 4_000, interval: 5 });

type Block = { readonly kind: 'ping' } | { readonly kind: 'event'; event: string; data: unknown };

/** The complete blocks of an SSE text, in the order they were sent. */
function parseBlocks(text: string): Block[] {
  return text
    .split('\n\n')
    .slice(0, -1) // The text after the last blank line is not complete yet.
    .map((block): Block => {
      if (block === ': ping') return { kind: 'ping' };
      const match = /^event: (.+)\ndata: (.+)$/.exec(block);
      if (!match) throw new Error(`Not an SSE event: ${block}`);
      return { kind: 'event', event: String(match[1]), data: JSON.parse(String(match[2])) };
    });
}

/** Opens GET /events like a browser, and keeps everything it receives. */
async function connect() {
  const response = await api.app.inject({ url: '/events', payloadAsStream: true });
  let text = '';
  let closed = false;
  const stream = response.stream();
  stream.on('data', (chunk: Buffer) => (text += chunk.toString()));
  stream.on('error', () => (closed = true));
  stream.on('close', () => (closed = true));

  const blocks = () => parseBlocks(text);
  const events = () => blocks().flatMap((block) => (block.kind === 'event' ? [block] : []));
  const states = (): SseState[] =>
    events()
      .filter(({ event }) => event === SSE_EVENTS.state)
      .map(({ data }) => sseStateSchema.parse(data));
  return {
    response,
    /** 'ping' or the event name of each block, in order. */
    kinds: () => blocks().map((block) => (block.kind === 'ping' ? 'ping' : block.event)),
    events,
    states,
    latest: () => states().at(-1),
    isClosed: () => closed,
  };
}

type Browser = Awaited<ReturnType<typeof connect>>;

/** Waits for the state that every stream sends first. */
async function connected(): Promise<Browser> {
  const browser = await connect();
  await until(() => {
    expect(browser.states()).toHaveLength(1);
  });
  return browser;
}

function reportTap1(remainingSec?: number, retained = false): void {
  const tap = remainingSec === undefined ? { open: false } : { open: true, remainingSec };
  const taps = [
    { tapId: 1, ...tap },
    { tapId: 2, open: false },
  ];
  api.transport.receive(TOPICS.state, { ...BOOT, active: true, taps }, retained);
}

describe('on connect', () => {
  it('answers with an event stream that is not cached', async () => {
    const { response } = await connect();
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
    });
  });

  it('sends the full state first', async () => {
    api.transport.receive(TOPICS.status, { online: true });
    reportTap1(600);
    const browser = await connected();
    expect(browser.kinds()[0]).toBe(SSE_EVENTS.state);
    expect(browser.states()[0]).toEqual({
      online: true,
      active: true,
      clockSynced: true,
      taps: [
        {
          tapId: 1,
          name: 'Tap 1',
          open: true,
          source: 'manual',
          endsAt: '2026-12-10T04:10:00.000Z',
        },
        { tapId: 2, name: 'Tap 2', open: false },
      ],
    });
  });

  it.each([true, false])(
    'before the first report, sends the saved mode (%s) and no taps',
    async (active) => {
      api.system.setActive(active);
      const browser = await connected();
      expect(browser.states()[0]).toEqual({
        online: false,
        active,
        clockSynced: true,
        taps: [],
      });
    },
  );

  it('has no HEAD route, which would leave a stream open', async () => {
    const { statusCode } = await api.app.inject({ method: 'HEAD', url: '/events' });
    expect(statusCode).toBe(404);
  });
});

describe('state updates', () => {
  it('reach every browser when the device reports', async () => {
    const browsers = [await connected(), await connected()];
    reportTap1(60);
    for (const browser of browsers) {
      await until(() => {
        expect(browser.latest()?.taps[0]).toMatchObject({ tapId: 1, open: true });
      });
    }
  });

  it('follow the device and the broker going online and offline', async () => {
    const browser = await connected();
    const online = (expected: boolean) =>
      until(() => {
        expect(browser.latest()?.online).toBe(expected);
      });
    api.transport.receive(TOPICS.status, { online: true });
    await online(true);
    api.transport.receive(TOPICS.status, { online: false });
    await online(false);
    api.transport.receive(TOPICS.status, { online: true });
    await online(true);
    api.transport.handlers?.disconnected();
    await online(false);
  });

  it('have no end time while it is unknown', async () => {
    const browser = await connected();
    reportTap1(60, true);
    await until(() => {
      expect(browser.latest()?.taps[0]).toEqual({ tapId: 1, name: 'Tap 1', open: true });
    });
  });

  it.each(['schedule', 'manual'] as const)('say that the source is %s', async (source) => {
    const browser = await connected();
    new EventRepository(api.db).add({ tapId: 1, type: 'opened', source }, NOW);
    reportTap1(60);
    await until(() => {
      expect(browser.latest()?.taps[0]).toMatchObject({ open: true, source });
    });
    reportTap1();
    await until(() => {
      expect(browser.latest()?.taps[0]).toEqual({ tapId: 1, name: 'Tap 1', open: false });
    });
  });

  it('include a new tap name at once', async () => {
    reportTap1();
    const browser = await connected();
    await api.app.inject({ method: 'PATCH', url: '/taps/1', payload: { name: 'Roses' } });
    await until(() => {
      expect(browser.latest()?.taps[0]?.name).toBe('Roses');
    });
  });

  /** A change that always sends a state, to show that nothing else was sent before it. */
  async function sendMarker(browser: Browser): Promise<void> {
    await api.app.inject({ method: 'PATCH', url: '/taps/2', payload: { name: 'Marker' } });
    await until(() => {
      expect(browser.latest()?.taps[1]?.name).toBe('Marker');
    });
  }

  it('are not sent for a command, only for what the device reports', async () => {
    api.system.setActive(true);
    api.transport.receive(TOPICS.status, { online: true });
    reportTap1();
    const browser = await connected();
    const { statusCode } = await api.app.inject({
      method: 'POST',
      url: '/taps/1/open',
      payload: { durationSec: 60 },
    });
    expect(statusCode).toBe(202);
    await sendMarker(browser);
    expect(browser.kinds()).toEqual([SSE_EVENTS.state, SSE_EVENTS.state]); // First and marker.
  });

  it('are not sent for an invalid message', async () => {
    reportTap1();
    const browser = await connected();
    api.transport.receive(TOPICS.state, { active: true });
    await sendMarker(browser);
    expect(browser.kinds()).toEqual([SSE_EVENTS.state, SSE_EVENTS.state]); // First and marker.
  });
});

it('sends command-rejected with the commandId and reason', async () => {
  const browser = await connected();
  api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
  await until(() => {
    expect(browser.events().slice(1)).toEqual([
      {
        kind: 'event',
        event: SSE_EVENTS.commandRejected,
        data: { commandId, reason: 'SYSTEM_INACTIVE' },
      },
    ]);
  });
  expect(sseCommandRejectedSchema.safeParse(browser.events()[1]?.data).success).toBe(true);
});

it('says which tap a rejected command was for', async () => {
  api.system.setActive(true);
  api.transport.receive(TOPICS.status, { online: true });
  const browser = await connected();
  const opened = await api.app.inject({
    method: 'POST',
    url: '/taps/2/open',
    payload: { durationSec: 60 },
  });
  const { commandId: sentId } = commandAcceptedSchema.parse(opened.json());
  api.transport.receive(TOPICS.eventRejected, { commandId: sentId, reason: 'SYSTEM_INACTIVE' });
  await until(() => {
    expect(browser.events().slice(1)).toEqual([
      {
        kind: 'event',
        event: SSE_EVENTS.commandRejected,
        data: { commandId: sentId, tapId: 2, reason: 'SYSTEM_INACTIVE' },
      },
    ]);
  });
});

describe('the connection', () => {
  it('gets a ping every 30 seconds', async () => {
    const browser = await connect();
    // No waiting before this report: each retry of until() would move the fake clock.
    vi.advanceTimersByTime(HEARTBEAT_MS - 1);
    reportTap1(); // Arrives after anything sent before it.
    await until(() => {
      expect(browser.states()).toHaveLength(2);
    });
    // No ping before the report. The retries above moved the fake clock, so one may follow it.
    expect(browser.kinds().slice(0, 2)).toEqual([SSE_EVENTS.state, SSE_EVENTS.state]);
    vi.advanceTimersByTime(1);
    await until(() => {
      expect(browser.kinds()).toContain('ping');
    });
  });

  it('is cleaned up when the browser leaves', async () => {
    const { response } = await connect();
    const other = await connected();
    expect(vi.getTimerCount()).toBe(2);
    response.raw.res.destroy(); // What the server sees when the connection is lost.
    await until(() => {
      expect(vi.getTimerCount()).toBe(1);
    });
    reportTap1(60);
    await until(() => {
      expect(other.latest()?.taps).toHaveLength(2);
    });
  });

  it('is closed when the browser stops reading, instead of filling the memory', async () => {
    await api.app.inject({ url: '/events', payloadAsStream: true }); // Never read.
    const other = await connected();
    expect(vi.getTimerCount()).toBe(2);
    // All in one go: between event loop turns, the test client's socket lets the server's
    // buffer drain, so spaced-out reports might never fill it. Both the test client's buffer
    // and the server's must fill, and their default size depends on the platform (16 KiB on
    // Windows, 64 KiB on Linux), so the count comes from it. Each state event is over 100 bytes.
    const reports = Math.ceil((4 * getDefaultHighWaterMark(false)) / 100);
    for (let i = 0; i < reports; i++) reportTap1(60);
    await until(() => {
      expect(vi.getTimerCount()).toBe(1);
    });
    await until(() => {
      expect(other.states()).toHaveLength(reports + 1); // The reading browser got them all.
    });
    expect(other.isClosed()).toBe(false);
  });

  it('is closed when the backend shuts down', async () => {
    const browser = await connect();
    await api.app.close();
    await until(() => {
      expect(browser.isClosed()).toBe(true);
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('tells the browser when the clock gets synced', async () => {
  await api.app.close();
  let synced = false;
  api = buildTestApi({ now: () => NOW }, { isClockSynced: () => synced });
  const browser = await connected();
  expect(browser.latest()?.clockSynced).toBe(false);
  synced = true;
  vi.advanceTimersByTime(CLOCK_CHECK_INTERVAL_MS);
  await until(() => {
    expect(browser.latest()?.clockSynced).toBe(true);
  });
});
