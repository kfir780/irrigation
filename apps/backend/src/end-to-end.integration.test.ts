// Backend + real Mosquitto (Docker) + simulator, over real HTTP and MQTT (DESIGN.md §10).
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ERROR_CODES,
  EVENTS_URL,
  REJECTION_REASONS,
  SYSTEM_URL,
  TOPICS,
  tapClosePath,
  tapOpenPath,
  type SseState,
} from '@irrigation/contract';
import { CLIENT_ID, DeviceConnection, SimulatedDevice } from '@irrigation/simulator/testing';
import { connectAsync } from 'mqtt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Backend } from './backend.js';
import { systemClock, type Clock } from './clock.js';
import type { Config } from './config.js';
import { openDatabase } from './db/database.js';
import { EventRepository } from './repositories/events.js';
import { OFFLINE_HOLD_MS } from './services/connection-log.js';
import { TestBroker } from './testing/broker.js';
import { SseClient } from './testing/sse-client.js';

const TAP_IDS = [1, 2, 3, 4, 5, 6];
/** In each test's own temp folder. */
const DB_FILE = 'irrigation.db';
/** Real MQTT round trips; the backend reconnects to a restarted broker after 5 s. */
const WAIT = { timeout: 15_000, interval: 50 };

interface RunningBackend {
  readonly backend: Backend;
  readonly url: string;
  readonly live: SseClient;
}

interface RunningDevice {
  readonly device: SimulatedDevice;
  readonly connection: DeviceConnection;
}

let broker: TestBroker;
let dataDir: string;
let backends: RunningBackend[];
let devices: RunningDevice[];
beforeEach(async () => {
  broker = await TestBroker.start();
  dataDir = mkdtempSync(join(tmpdir(), 'irrigation-'));
  backends = [];
  devices = [];
});
afterEach(async () => {
  for (const { connection } of devices) await connection.stop();
  for (const running of backends) await stopBackend(running);
  await broker.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Listens and opens the SSE stream before connecting to the broker, so no event is missed. */
async function startBackend(clock: Clock = systemClock): Promise<RunningBackend> {
  const config: Config = {
    port: 0,
    host: '127.0.0.1',
    logLevel: 'silent',
    dbPath: join(dataDir, DB_FILE), // The same file after a restart.
    mqttUrl: broker.url,
    mqttUsername: broker.username,
    mqttPassword: broker.password,
    clockSyncFile: undefined,
    webDistDir: undefined,
  };
  const backend = new Backend(config, clock);
  const url = await backend.app.listen({ host: config.host, port: config.port });
  const live = await SseClient.open(`${url}${EVENTS_URL}`);
  backend.start();
  const running = { backend, url, live };
  backends.push(running);
  return running;
}

async function stopBackend(running: RunningBackend): Promise<void> {
  backends = backends.filter((other) => other !== running);
  running.live.close();
  await running.backend.app.close();
}

const millis = () => performance.now();

function startDeviceConnection(device: SimulatedDevice): RunningDevice {
  const config = {
    mqttUrl: broker.url,
    mqttUsername: broker.username,
    mqttPassword: broker.password,
    resetReason: 'POWER_ON',
  } as const;
  const connection = new DeviceConnection(config, device, millis, () => undefined);
  connection.start();
  const running = { device, connection };
  devices.push(running);
  return running;
}

/** A freshly flashed device: inactive until the backend's retained cmd/active arrives. */
function startDevice(maxDurationSec?: number): RunningDevice {
  const newBootId = () => randomBytes(4).toString('hex');
  return startDeviceConnection(
    new SimulatedDevice(TAP_IDS, millis, newBootId, false, 'POWER_ON', maxDurationSec),
  );
}

async function crashDevice(running: RunningDevice): Promise<void> {
  devices = devices.filter((other) => other !== running);
  await running.connection.crash();
}

async function send(
  url: string,
  method: 'POST' | 'PUT',
  path: string,
  body?: object,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${url}${path}`, {
    method,
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

function tap(state: SseState | undefined, tapId: number) {
  return state?.taps.find((candidate) => candidate.tapId === tapId);
}

/** Turns the system on and waits until the device itself reports it. */
async function activate({ url, live }: RunningBackend): Promise<void> {
  await vi.waitFor(() => {
    expect(live.latest?.online).toBe(true);
  }, WAIT);
  expect(await send(url, 'PUT', SYSTEM_URL, { active: true })).toMatchObject({ status: 202 });
  await vi.waitFor(() => {
    expect(live.latest).toMatchObject({ online: true, active: true });
    expect(live.latest?.taps).toHaveLength(TAP_IDS.length); // Reported by the device.
  }, WAIT);
}

it('opens a tap, shows it on SSE with its end time, and the device closes it when time is up', async () => {
  const running = await startBackend();
  startDevice();
  await activate(running);

  const opened = await send(running.url, 'POST', tapOpenPath(1), { durationSec: 2 });
  expect(opened.status).toBe(202);

  await vi.waitFor(() => {
    expect(tap(running.live.latest, 1)).toMatchObject({ open: true, source: 'manual' });
  }, WAIT);
  const endsAt = tap(running.live.latest, 1)?.endsAt;
  expect(endsAt).toBeDefined();
  const leftMs = Date.parse(endsAt ?? '') - Date.now();
  expect(leftMs).toBeGreaterThan(0);
  expect(leftMs).toBeLessThanOrEqual(3_000);

  await vi.waitFor(() => {
    expect(tap(running.live.latest, 1)).toMatchObject({ open: false });
  }, WAIT);
});

it('closes an open tap on request', async () => {
  const running = await startBackend();
  const { device } = startDevice();
  await activate(running);
  await send(running.url, 'POST', tapOpenPath(1), { durationSec: 600 });
  await vi.waitFor(() => {
    expect(tap(running.live.latest, 1)?.open).toBe(true);
  }, WAIT);

  expect(await send(running.url, 'POST', tapClosePath(1))).toMatchObject({ status: 202 });

  await vi.waitFor(() => {
    expect(tap(running.live.latest, 1)?.open).toBe(false);
  }, WAIT);
  expect(device.anyOpen).toBe(false);
});

it('passes a rejection from the device to SSE with the same commandId, and logs it', async () => {
  const running = await startBackend();
  startDevice(60); // Lower than the backend's max, so only the device refuses.
  await activate(running);

  const opened = await send(running.url, 'POST', tapOpenPath(1), { durationSec: 120 });
  expect(opened.status).toBe(202);
  const { commandId } = opened.body as { commandId: string };

  await vi.waitFor(() => {
    expect(running.live.rejections).toEqual([
      { commandId, tapId: 1, reason: REJECTION_REASONS.DURATION_TOO_LONG },
    ]);
  }, WAIT);
  expect(tap(running.live.latest, 1)?.open).toBe(false);

  // The event log is written before SSE hears of it (listeners are called in order).
  const db = openDatabase(join(dataDir, DB_FILE));
  try {
    const logged = new EventRepository(db).list().filter((event) => event.type === 'rejected');
    expect(logged).toEqual([
      expect.objectContaining({
        commandId,
        tapId: 1,
        source: 'manual',
        reason: REJECTION_REASONS.DURATION_TOO_LONG,
      }),
    ]);
  } finally {
    db.$client.close();
  }
});

it('goes offline on the Last Will and then refuses commands with DEVICE_OFFLINE', async () => {
  const running = await startBackend();
  const device = startDevice();
  await activate(running);

  await crashDevice(device);

  await vi.waitFor(() => {
    expect(running.live.latest?.online).toBe(false);
  }, WAIT);
  const offline = { status: 409, body: { error: ERROR_CODES.DEVICE_OFFLINE } };
  const { url } = running;
  expect(await send(url, 'POST', tapOpenPath(1), { durationSec: 60 })).toMatchObject(offline);
  expect(await send(url, 'POST', tapClosePath(1))).toMatchObject(offline);
  expect(await send(url, 'PUT', SYSTEM_URL, { active: false })).toMatchObject(offline);
});

it('counts a silent device as offline, though the broker still says it is online', async () => {
  const first = await startBackend();
  const { connection } = startDevice();
  await activate(first);
  // Hangs while staying connected: no Last Will, so the retained status stays online.
  connection.freeze();
  await stopBackend(first);

  const second = await startBackend();

  // Online from the retained status at first; offline once its cmd/report gets no answer.
  await vi.waitFor(() => {
    expect(second.live.states.some((state) => state.online)).toBe(true);
    expect(second.live.latest?.online).toBe(false);
  }, WAIT);
  const offline = { status: 409, body: { error: ERROR_CODES.DEVICE_OFFLINE } };
  const { url } = second;
  expect(await send(url, 'POST', tapOpenPath(1), { durationSec: 60 })).toMatchObject(offline);
});

it('publishes the saved mode again after the broker lost it', async () => {
  const running = await startBackend();
  const first = startDevice();
  await activate(running);
  await crashDevice(first);
  // The broker has no persistence: a restart forgets the retained cmd/active.
  await broker.restart();

  const { device } = startDevice();

  // Only the backend's publish on reconnect can make a freshly flashed device active.
  await vi.waitFor(() => {
    expect(device.state().active).toBe(true);
  }, WAIT);
});

it('after a backend restart, the open tap has no end time until the device reports again', async () => {
  const first = await startBackend();
  startDevice();
  await activate(first);
  await send(first.url, 'POST', tapOpenPath(1), { durationSec: 600 });
  await vi.waitFor(() => {
    expect(tap(first.live.latest, 1)?.endsAt).toBeDefined();
  }, WAIT);
  await stopBackend(first);

  const second = await startBackend();

  // The retained state comes first, then the fresh one the backend asked for with cmd/report.
  await vi.waitFor(() => {
    expect(tap(second.live.latest, 1)?.endsAt).toBeDefined();
  }, WAIT);
  const states = second.live.states.map((state) => tap(state, 1));
  const unknown = states.findIndex((t) => t?.open === true && t.endsAt === undefined);
  const known = states.findIndex((t) => t?.open === true && t.endsAt !== undefined);
  expect(unknown).toBeGreaterThanOrEqual(0);
  expect(unknown).toBeLessThan(known);
  expect(tap(second.live.latest, 1)).toMatchObject({ open: true, source: 'manual' });
});

describe('the history of the connection', () => {
  /** The saved events about the device itself, e.g. "offline CONNECTION_LOST". */
  function connectionEvents(): string[] {
    const db = openDatabase(join(dataDir, DB_FILE));
    try {
      return new EventRepository(db)
        .list()
        .filter(({ source }) => source === 'device')
        .map(({ type, reason }) => [type, reason].filter(Boolean).join(' '));
    } finally {
      db.$client.close();
    }
  }

  async function untilOnline({ live }: RunningBackend): Promise<void> {
    await vi.waitFor(() => {
      expect(live.latest).toMatchObject({ online: true });
      expect(live.latest?.taps).toHaveLength(TAP_IDS.length);
      expect(connectionEvents()).toContain('restarted POWER_ON'); // So a fresh state arrived.
    }, WAIT);
  }

  /** Longer than an `offline` waits, so that one that should not be there would be. */
  const afterTheWait = () => new Promise((resolve) => setTimeout(resolve, OFFLINE_HOLD_MS + 1_000));

  it('has the Last Will, and the return as a new boot', async () => {
    const running = await startBackend();
    const first = startDevice();
    await untilOnline(running);

    await crashDevice(first);
    await vi.waitFor(() => {
      expect(connectionEvents()).toEqual(['restarted POWER_ON', 'offline CONNECTION_LOST']);
    }, WAIT);
    startDevice();

    await vi.waitFor(() => {
      expect(connectionEvents()).toEqual([
        'restarted POWER_ON',
        'offline CONNECTION_LOST',
        'restarted POWER_ON',
        'online',
      ]);
    }, WAIT);
  });

  it('has a fast reconnect, which Mosquitto reports when the new connection takes over', async () => {
    await startBackend();
    const { username, password } = broker;
    const json = (payload: object) => JSON.stringify(payload);
    const device = new SimulatedDevice(TAP_IDS, millis, () => '0a1b2c3d');
    // The old connection, still open for Mosquitto while the device already makes a new one.
    const old = await connectAsync(broker.url, {
      username,
      password,
      clientId: CLIENT_ID,
      reconnectPeriod: 0,
      will: {
        topic: TOPICS.status.topic,
        payload: Buffer.from(json({ online: false })),
        qos: TOPICS.status.qos,
        retain: TOPICS.status.retain,
      },
    });
    old.on('error', () => undefined);
    await old.publishAsync(TOPICS.state.topic, json(device.state()), { qos: 1, retain: true });
    await old.publishAsync(TOPICS.status.topic, json({ online: true }), { qos: 1, retain: true });
    // Until the backend has connected, these messages are only stored ones for it.
    await vi.waitFor(async () => {
      await old.publishAsync(TOPICS.state.topic, json(device.state()), { qos: 1, retain: true });
      expect(connectionEvents()).toEqual(['restarted POWER_ON']);
    }, WAIT);

    startDeviceConnection(device);

    await vi.waitFor(() => {
      expect(connectionEvents()).toEqual([
        'restarted POWER_ON',
        'offline CONNECTION_LOST',
        'online',
      ]);
    }, WAIT);
    await old.endAsync(true);
  });

  it('has nothing after Mosquitto restarts, though it sends the Last Will while it stops', async () => {
    const running = await startBackend();
    startDevice();
    await untilOnline(running);

    await broker.restart();
    await vi.waitFor(() => {
      expect(running.live.latest?.online).toBe(false);
    }, WAIT);
    await vi.waitFor(() => {
      expect(running.live.latest?.online).toBe(true);
    }, WAIT);
    await afterTheWait();

    expect(connectionEvents()).toEqual(['restarted POWER_ON']);
  });

  it('has nothing after only the backend restarts', async () => {
    const first = await startBackend();
    startDevice();
    await untilOnline(first);
    await stopBackend(first);

    await untilOnline(await startBackend());
    await afterTheWait();

    expect(connectionEvents()).toEqual(['restarted POWER_ON']);
  });

  it('has a silent device, which Mosquitto still calls online', async () => {
    let jumpMs = 0;
    const running = await startBackend({ now: () => new Date(Date.now() + jumpMs) });
    const { connection } = startDevice();
    await untilOnline(running);

    connection.freeze();
    // After a clock jump the backend asks for a report at once, so the test need not wait for
    // 3 missed heartbeats.
    jumpMs = 3_600_000;

    await vi.waitFor(
      () => {
        expect(connectionEvents()).toEqual(['restarted POWER_ON', 'offline SILENT']);
      },
      { ...WAIT, timeout: 30_000 },
    );
  });
});
