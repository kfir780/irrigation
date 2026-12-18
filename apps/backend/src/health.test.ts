import { HEALTH_URL, healthSchema } from '@irrigation/contract';
import { afterEach, expect, it } from 'vitest';
import type { App } from './app.js';
import { buildTestApi } from './testing/test-api.js';

const clock = { now: () => new Date('2026-12-09T04:00:00.000Z') };

let app: App | undefined;
afterEach(async () => {
  await app?.close();
});

async function getHealth(): Promise<{ statusCode: number; body: unknown }> {
  if (!app) throw new Error('build the app first');
  const response = await app.inject({ method: 'GET', url: HEALTH_URL });
  return { statusCode: response.statusCode, body: healthSchema.parse(response.json()) };
}

it('answers 200 before the broker connects and the clock is synced', async () => {
  app = buildTestApi(clock, { isClockSynced: () => false }).app;
  expect(await getHealth()).toEqual({
    statusCode: 200,
    body: { status: 'ok', broker: 'disconnected', clockSynced: false },
  });
});

it('reports the broker connection and the synced clock', async () => {
  const api = buildTestApi(clock);
  app = api.app;
  api.transport.handlers?.connected();
  expect(await getHealth()).toEqual({
    statusCode: 200,
    body: { status: 'ok', broker: 'connected', clockSynced: true },
  });
});

it('still answers 200 after the broker connection is lost', async () => {
  const api = buildTestApi(clock);
  app = api.app;
  api.transport.handlers?.connected();
  api.transport.handlers?.disconnected();
  expect(await getHealth()).toEqual({
    statusCode: 200,
    body: { status: 'ok', broker: 'disconnected', clockSynced: true },
  });
});
