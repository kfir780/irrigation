// Backend + real Mosquitto (Docker) + simulator, over real HTTP and MQTT (DESIGN.md §10).
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ERROR_CODES, REJECTION_REASONS, type SseState } from '@irrigation/contract';
import { DeviceConnection, SimulatedDevice } from '@irrigation/simulator/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Backend } from './backend.js';
import { systemClock } from './clock.js';
import type { Config } from './config.js';
import { openDatabase } from './db/database.js';
import { EventRepository } from './repositories/events.js';
import { EVENTS_URL, SYSTEM_URL, TAPS_URL } from './routes/paths.js';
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
async function startBackend(): Promise<RunningBackend> {
  const config: Config = {
    port: 0,
    host: '127.0.0.1',
    logLevel: 'silent',
    dbPath: join(dataDir, DB_FILE), // The same file after a restart.
    mqttUrl: broker.url,
    mqttUsername: broker.username,
    mqttPassword: broker.password,
    clockSyncFile: undefined,
  };
  const backend = new Backend(config, systemClock);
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

/** A freshly flashed device: inactive until the backend's retained cmd/active arrives. */
function startDevice(maxDurationSec?: number): RunningDevice {
  const millis = () => performance.now();
  const newBootId = () => randomBytes(4).toString('hex');
  const device = new SimulatedDevice(TAP_IDS, millis, newBootId, false, 'POWER_ON', maxDurationSec);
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

  const opened = await send(running.url, 'POST', `${TAPS_URL}/1/open`, { durationSec: 2 });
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
  await send(running.url, 'POST', `${TAPS_URL}/1/open`, { durationSec: 600 });
  await vi.waitFor(() => {
    expect(tap(running.live.latest, 1)?.open).toBe(true);
  }, WAIT);

  expect(await send(running.url, 'POST', `${TAPS_URL}/1/close`)).toMatchObject({ status: 202 });

  await vi.waitFor(() => {
    expect(tap(running.live.latest, 1)?.open).toBe(false);
  }, WAIT);
  expect(device.anyOpen).toBe(false);
});

it('passes a rejection from the device to SSE with the same commandId, and logs it', async () => {
  const running = await startBackend();
  startDevice(60); // Lower than the backend's max, so only the device refuses.
  await activate(running);

  const opened = await send(running.url, 'POST', `${TAPS_URL}/1/open`, { durationSec: 120 });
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
  expect(await send(url, 'POST', `${TAPS_URL}/1/open`, { durationSec: 60 })).toMatchObject(offline);
  expect(await send(url, 'POST', `${TAPS_URL}/1/close`)).toMatchObject(offline);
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
  expect(await send(url, 'POST', `${TAPS_URL}/1/open`, { durationSec: 60 })).toMatchObject(offline);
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
  await send(first.url, 'POST', `${TAPS_URL}/1/open`, { durationSec: 600 });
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
