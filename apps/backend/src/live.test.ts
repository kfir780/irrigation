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

/** Lets the streams pass on what was written to them. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Opens GET /events like a browser. `read` returns the text received since the last read. */
async function connect() {
  const response = await api.app.inject({ url: '/events', payloadAsStream: true });
  let text = '';
  let closed = false;
  const stream = response.stream();
  stream.on('data', (chunk: Buffer) => (text += chunk.toString()));
  stream.on('error', () => (closed = true));
  stream.on('close', () => (closed = true));
  const read = async (): Promise<string> => {
    await flush();
    const received = text;
    text = '';
    return received;
  };
  return { response, read, isClosed: () => closed };
}

function parseEvents(text: string): { event: string; data: unknown }[] {
  return text
    .split('\n\n')
    .filter((block) => block !== '')
    .map((block) => {
      const match = /^event: (.+)\ndata: (.+)$/.exec(block);
      if (!match) throw new Error(`Not an SSE event: ${block}`);
      return { event: String(match[1]), data: JSON.parse(String(match[2])) as unknown };
    });
}

/** Expects exactly one event, a valid state. */
function parseState(text: string): SseState {
  const events = parseEvents(text);
  expect(events.map(({ event }) => event)).toEqual([SSE_EVENTS.state]);
  return sseStateSchema.parse(events[0]?.data);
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
    const { read } = await connect();
    expect(parseState(await read())).toEqual({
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
      const { read } = await connect();
      expect(parseState(await read())).toEqual({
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
    const browsers = [await connect(), await connect()];
    for (const { read } of browsers) await read();
    reportTap1(60);
    for (const { read } of browsers) {
      expect(parseState(await read()).taps[0]).toMatchObject({ tapId: 1, open: true });
    }
  });

  it('follow the device and the broker going online and offline', async () => {
    const { read } = await connect();
    await read();
    api.transport.receive(TOPICS.status, { online: true });
    expect(parseState(await read()).online).toBe(true);
    api.transport.receive(TOPICS.status, { online: false });
    expect(parseState(await read()).online).toBe(false);
    api.transport.receive(TOPICS.status, { online: true });
    await read();
    api.transport.handlers?.disconnected();
    expect(parseState(await read()).online).toBe(false);
  });

  it('have no end time while it is unknown', async () => {
    const { read } = await connect();
    await read();
    reportTap1(60, true);
    expect(parseState(await read()).taps[0]).toEqual({ tapId: 1, name: 'Tap 1', open: true });
  });

  it.each(['schedule', 'manual'] as const)('say that the source is %s', async (source) => {
    const { read } = await connect();
    await read();
    new EventRepository(api.db).add({ tapId: 1, type: 'opened', source }, NOW);
    reportTap1(60);
    expect(parseState(await read()).taps[0]?.source).toBe(source);
    reportTap1();
    expect(parseState(await read()).taps[0]).toEqual({ tapId: 1, name: 'Tap 1', open: false });
  });

  it('include a new tap name at once', async () => {
    reportTap1();
    const { read } = await connect();
    await read();
    await api.app.inject({ method: 'PATCH', url: '/taps/1', payload: { name: 'Roses' } });
    expect(parseState(await read()).taps[0]?.name).toBe('Roses');
  });

  it('are not sent for a command, only for what the device reports', async () => {
    api.system.setActive(true);
    api.transport.receive(TOPICS.status, { online: true });
    const { read } = await connect();
    await read();
    const { statusCode } = await api.app.inject({
      method: 'POST',
      url: '/taps/1/open',
      payload: { durationSec: 60 },
    });
    expect(statusCode).toBe(202);
    expect(await read()).toBe('');
  });

  it('are not sent for an invalid message', async () => {
    const { read } = await connect();
    await read();
    api.transport.receive(TOPICS.state, { active: true });
    expect(await read()).toBe('');
  });
});

it('sends command-rejected with the commandId and reason', async () => {
  const { read } = await connect();
  await read();
  api.transport.receive(TOPICS.eventRejected, { commandId, reason: 'SYSTEM_INACTIVE' });
  const events = parseEvents(await read());
  expect(events).toEqual([
    { event: SSE_EVENTS.commandRejected, data: { commandId, reason: 'SYSTEM_INACTIVE' } },
  ]);
  expect(sseCommandRejectedSchema.safeParse(events[0]?.data).success).toBe(true);
});

it('says which tap a rejected command was for', async () => {
  api.system.setActive(true);
  api.transport.receive(TOPICS.status, { online: true });
  const { read } = await connect();
  await read();
  const opened = await api.app.inject({
    method: 'POST',
    url: '/taps/2/open',
    payload: { durationSec: 60 },
  });
  const { commandId: sentId } = commandAcceptedSchema.parse(opened.json());
  api.transport.receive(TOPICS.eventRejected, { commandId: sentId, reason: 'SYSTEM_INACTIVE' });
  expect(parseEvents(await read())).toEqual([
    {
      event: SSE_EVENTS.commandRejected,
      data: { commandId: sentId, tapId: 2, reason: 'SYSTEM_INACTIVE' },
    },
  ]);
});

describe('the connection', () => {
  it('gets a ping every 30 seconds', async () => {
    const { read } = await connect();
    await read();
    vi.advanceTimersByTime(HEARTBEAT_MS - 1);
    expect(await read()).toBe('');
    vi.advanceTimersByTime(1);
    expect(await read()).toBe(': ping\n\n');
  });

  it('is cleaned up when the browser leaves', async () => {
    const { response } = await connect();
    const other = await connect();
    expect(vi.getTimerCount()).toBe(2);
    response.raw.res.destroy(); // What the server sees when the connection is lost.
    await flush();
    expect(vi.getTimerCount()).toBe(1);
    await other.read();
    reportTap1(60);
    expect(parseState(await other.read()).taps).toHaveLength(2);
  });

  it('is closed when the browser stops reading, instead of filling the memory', async () => {
    await api.app.inject({ url: '/events', payloadAsStream: true }); // Never read.
    const other = await connect();
    expect(vi.getTimerCount()).toBe(2);
    for (let i = 0; i < 1000; i++) {
      reportTap1(60);
      await other.read();
    }
    expect(vi.getTimerCount()).toBe(1);
    expect(other.isClosed()).toBe(false);
  });

  it('is closed when the backend shuts down', async () => {
    const { isClosed } = await connect();
    await api.app.close();
    await flush();
    expect(isClosed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('tells the browser when the clock gets synced', async () => {
  await api.app.close();
  let synced = false;
  api = buildTestApi({ now: () => NOW }, { isClockSynced: () => synced });
  const { read } = await connect();
  expect(parseState(await read()).clockSynced).toBe(false);
  synced = true;
  vi.advanceTimersByTime(CLOCK_CHECK_INTERVAL_MS);
  expect(parseState(await read()).clockSynced).toBe(true);
});
