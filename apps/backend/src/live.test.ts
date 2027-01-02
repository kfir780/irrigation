import {
  commandAcceptedSchema,
  historySchema,
  SSE_EVENTS,
  sseCommandRejectedSchema,
  sseStateSchema,
  TOPICS,
  type SseState,
} from '@irrigation/contract';
import { it as base, describe, expect, onTestFinished, vi } from 'vitest';
import type { Clock } from './clock.js';
import { CLOCK_CHECK_INTERVAL_MS } from './clock-sync.js';
import { EventRepository } from './repositories/events.js';
import { PING_INTERVAL_MS } from './routes/live.js';
import { BOOT } from './testing/fake-transport.js';
import { buildTestApi } from './testing/test-api.js';

const NOW = new Date('2026-12-10T04:00:00.000Z');
const commandId = '3f2b8a52-6c1d-4e0f-9a7b-5d4c3b2a1f00';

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
      if (block === 'event: ping\ndata: {}') return { kind: 'ping' };
      const match = /^event: (.+)\ndata: (.+)$/.exec(block);
      if (!match) throw new Error(`Not an SSE event: ${block}`);
      return { kind: 'event', event: String(match[1]), data: JSON.parse(String(match[2])) };
    });
}

type Api = ReturnType<typeof buildTestApi>;

/** One browser's GET /events stream, keeping everything it received, parsed as it arrives. */
class Browser {
  private pending = '';
  private readonly blocks: Block[] = [];
  private readonly parsedStates: SseState[] = [];
  private closed = false;

  constructor(readonly response: Awaited<ReturnType<Api['app']['inject']>>) {
    const stream = response.stream();
    stream.on('data', (chunk: Buffer) => {
      this.receive(chunk.toString());
    });
    stream.on('error', () => (this.closed = true));
    stream.on('close', () => (this.closed = true));
  }

  private receive(text: string): void {
    this.pending += text;
    const end = this.pending.lastIndexOf('\n\n') + 2;
    if (end < 2) return; // No complete block yet.
    const complete = this.pending.slice(0, end);
    this.pending = this.pending.slice(end);
    for (const block of parseBlocks(complete)) {
      this.blocks.push(block);
      if (block.kind === 'event' && block.event === SSE_EVENTS.state) {
        this.parsedStates.push(sseStateSchema.parse(block.data));
      }
    }
  }

  /** 'ping' or the event name of each block, in order. */
  kinds(): string[] {
    return this.blocks.map((block) => (block.kind === 'ping' ? 'ping' : block.event));
  }

  /** Without `history-changed`, which has its own tests. */
  events() {
    return this.blocks.flatMap((block) =>
      block.kind === 'event' && block.event !== SSE_EVENTS.historyChanged ? [block] : [],
    );
  }

  states(): readonly SseState[] {
    return this.parsedStates;
  }

  latest(): SseState | undefined {
    return this.parsedStates.at(-1);
  }

  isClosed(): boolean {
    return this.closed;
  }
}

/**
 * One test's own API and helpers. Nothing is shared between tests, so code that keeps
 * running after its test timed out can only reach its own, closed API, never the next test's.
 */
class Harness {
  constructor(readonly api: Api) {}

  /** Opens GET /events like a browser. */
  async connect(): Promise<Browser> {
    return new Browser(await this.api.app.inject({ url: '/events', payloadAsStream: true }));
  }

  /** Opens GET /events and waits for the state that every stream sends first. */
  async connected(): Promise<Browser> {
    const browser = await this.connect();
    await until(() => {
      expect(browser.states()).toHaveLength(1);
    });
    return browser;
  }

  reportTap1(remainingSec?: number, retained = false): void {
    const tap = remainingSec === undefined ? { open: false } : { open: true, remainingSec };
    const taps = [
      { tapId: 1, ...tap },
      { tapId: 2, open: false },
    ];
    this.api.transport.receive(TOPICS.state, { ...BOOT, active: true, taps }, retained);
  }

  /** A change that always sends a state, to show that nothing else was sent before it. */
  async sendMarker(browser: Browser): Promise<void> {
    await this.api.app.inject({ method: 'PATCH', url: '/taps/2', payload: { name: 'Marker' } });
    await until(() => {
      expect(browser.latest()?.taps[1]?.name).toBe('Marker');
    });
  }
}

/** A Harness that is closed when its test ends, also when it timed out. */
function newHarness(...options: Parameters<typeof buildTestApi>): Harness {
  const api = buildTestApi(...options);
  onTestFinished(async () => {
    await api.app.close();
  });
  return new Harness(api);
}

const it = base.extend<{ clock: Clock; t: Harness }>({
  // Every test, before its API exists, so the API's intervals are fake too.
  clock: [
    // eslint-disable-next-line no-empty-pattern -- vitest reads a fixture's dependencies from this pattern.
    async ({}, use) => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      await use({ now: () => NOW });
      vi.useRealTimers();
    },
    { auto: true },
  ],
  t: async ({ clock }, use) => {
    const harness = new Harness(buildTestApi(clock));
    await use(harness);
    await harness.api.app.close();
  },
});

describe('on connect', () => {
  it('answers with an event stream that is not cached', async ({ t }) => {
    const { response } = await t.connect();
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
    });
  });

  it('sends the full state first', async ({ t }) => {
    t.api.transport.receive(TOPICS.status, { online: true });
    t.reportTap1(600);
    const browser = await t.connected();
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

  it.for([true, false])(
    'before the first report, sends the saved mode (%s) and no taps',
    async (active, { t }) => {
      t.api.system.setActive(active);
      const browser = await t.connected();
      expect(browser.states()[0]).toEqual({
        online: false,
        active,
        clockSynced: true,
        taps: [],
      });
    },
  );

  it('has no HEAD route, which would leave a stream open', async ({ t }) => {
    const { statusCode } = await t.api.app.inject({ method: 'HEAD', url: '/events' });
    expect(statusCode).toBe(404);
  });
});

describe('state updates', () => {
  it('reach every browser when the device reports', async ({ t }) => {
    const browsers = [await t.connected(), await t.connected()];
    t.reportTap1(60);
    for (const browser of browsers) {
      await until(() => {
        expect(browser.latest()?.taps[0]).toMatchObject({ tapId: 1, open: true });
      });
    }
  });

  it('follow the device and the broker going online and offline', async ({ t }) => {
    const browser = await t.connected();
    const online = (expected: boolean) =>
      until(() => {
        expect(browser.latest()?.online).toBe(expected);
      });
    t.api.transport.receive(TOPICS.status, { online: true });
    await online(true);
    t.api.transport.receive(TOPICS.status, { online: false });
    await online(false);
    t.api.transport.receive(TOPICS.status, { online: true });
    await online(true);
    t.api.transport.handlers?.disconnected();
    await online(false);
  });

  it('have no end time while it is unknown', async ({ t }) => {
    const browser = await t.connected();
    t.reportTap1(60, true);
    await until(() => {
      expect(browser.latest()?.taps[0]).toEqual({ tapId: 1, name: 'Tap 1', open: true });
    });
  });

  it.for(['schedule', 'manual'] as const)('say that the source is %s', async (source, { t }) => {
    const browser = await t.connected();
    new EventRepository(t.api.db).add({ tapId: 1, type: 'opened', source }, NOW);
    t.reportTap1(60);
    await until(() => {
      expect(browser.latest()?.taps[0]).toMatchObject({ open: true, source });
    });
    t.reportTap1();
    await until(() => {
      expect(browser.latest()?.taps[0]).toEqual({ tapId: 1, name: 'Tap 1', open: false });
    });
  });

  it('include a new tap name at once', async ({ t }) => {
    t.reportTap1();
    const browser = await t.connected();
    await t.api.app.inject({ method: 'PATCH', url: '/taps/1', payload: { name: 'Roses' } });
    await until(() => {
      expect(browser.latest()?.taps[0]?.name).toBe('Roses');
    });
  });

  it('are not sent for a command, only for what the device reports', async ({ t }) => {
    t.api.system.setActive(true);
    t.api.transport.receive(TOPICS.status, { online: true });
    t.reportTap1();
    const browser = await t.connected();
    const { statusCode } = await t.api.app.inject({
      method: 'POST',
      url: '/taps/1/open',
      payload: { durationSec: 60 },
    });
    expect(statusCode).toBe(202);
    await t.sendMarker(browser);
    expect(browser.kinds()).toEqual([SSE_EVENTS.state, SSE_EVENTS.state]); // First and marker.
  });

  it('are not sent for an invalid message', async ({ t }) => {
    t.reportTap1();
    const browser = await t.connected();
    t.api.transport.receive(TOPICS.state, { active: true });
    await t.sendMarker(browser);
    expect(browser.kinds()).toEqual([SSE_EVENTS.state, SSE_EVENTS.state]); // First and marker.
  });
});

it('sends command-rejected with the commandId and reason', async ({ t }) => {
  const browser = await t.connected();
  t.api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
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

it('says which tap a rejected command was for', async ({ t }) => {
  t.api.system.setActive(true);
  t.api.transport.receive(TOPICS.status, { online: true });
  const browser = await t.connected();
  const opened = await t.api.app.inject({
    method: 'POST',
    url: '/taps/2/open',
    payload: { durationSec: 60 },
  });
  const { commandId: sentId } = commandAcceptedSchema.parse(opened.json());
  t.api.transport.receive(TOPICS.eventRejected, { commandId: sentId, reason: 'SYSTEM_INACTIVE' });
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

describe('history-changed', () => {
  const count = (browser: Browser) =>
    browser.kinds().filter((kind) => kind === SSE_EVENTS.historyChanged).length;

  it('is sent to every browser once something is saved', async ({ t }) => {
    t.reportTap1();
    const browsers = [await t.connected(), await t.connected()];
    t.reportTap1(60);
    for (const browser of browsers) {
      await until(() => {
        expect(count(browser)).toBe(1);
      });
    }
    const history = await t.api.app.inject('/history');
    expect(historySchema.parse(history.json()).days[0]?.items[0]).toMatchObject({ kind: 'run' });
  });

  it('is not sent for a report that changes nothing', async ({ t }) => {
    t.reportTap1(60);
    const browser = await t.connected();
    t.reportTap1(50);
    await t.sendMarker(browser);
    expect(count(browser)).toBe(0);
  });

  it('is sent once for everything that is saved together', async ({ t }) => {
    t.reportTap1();
    const browser = await t.connected();
    const taps = [1, 2, 3, 4].map((tapId) => ({ tapId, open: true, remainingSec: 60 }));
    t.api.transport.receive(TOPICS.state, { ...BOOT, active: true, taps });
    await t.sendMarker(browser);
    expect(
      new EventRepository(t.api.db).list().filter(({ type }) => type === 'opened'),
    ).toHaveLength(4);
    expect(count(browser)).toBe(1);
  });
});

describe('the connection', () => {
  it('gets a ping every 30 seconds', async ({ t }) => {
    const browser = await t.connect();
    // No waiting before this report: each retry of until() would move the fake clock.
    vi.advanceTimersByTime(PING_INTERVAL_MS - 1);
    t.reportTap1(); // Arrives after anything sent before it.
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

  it('is cleaned up when the browser leaves', async ({ t }) => {
    const { response } = await t.connect();
    const other = await t.connected();
    expect(vi.getTimerCount()).toBe(2);
    response.raw.res.destroy(); // What the server sees when the connection is lost.
    await until(() => {
      expect(vi.getTimerCount()).toBe(1);
    });
    t.reportTap1(60);
    await until(() => {
      expect(other.latest()?.taps).toHaveLength(2);
    });
  });

  // A browser that stops reading is closed: see routes/live-stream.test.ts. Over HTTP it
  // depends on the test client's and the OS's buffers, which differ between Windows and Linux.

  it('is closed when the backend shuts down', async ({ t }) => {
    const browser = await t.connect();
    await t.api.app.close();
    await until(() => {
      expect(browser.isClosed()).toBe(true);
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Builds its own harness, with a clock that is not synced yet.
it('tells the browser when the clock gets synced', async ({ clock }) => {
  let synced = false;
  const t = newHarness(clock, { isClockSynced: () => synced });
  const browser = await t.connected();
  expect(browser.latest()?.clockSynced).toBe(false);
  synced = true;
  vi.advanceTimersByTime(CLOCK_CHECK_INTERVAL_MS);
  await until(() => {
    expect(browser.latest()?.clockSynced).toBe(true);
  });
});
