import { Writable } from 'node:stream';
import { errorResponseSchema, tapParamsSchema } from '@irrigation/contract';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type App, buildApp } from './app.js';
import { AppError } from './errors.js';

/** Collects the app's JSON log lines, to check that errors are logged. */
function logCollector() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      callback();
    },
  });
  return { lines, stream };
}

/** An app with test-only routes that exercise each error path. */
function buildTestApp(logger: Parameters<typeof buildApp>[0]['logger'] = false): App {
  const app = buildApp({ logger });
  app.post(
    '/test/body',
    { schema: { body: z.object({ durationSec: z.number().int() }) } },
    (request) => ({ durationSec: request.body.durationSec }),
  );
  app.get('/test/taps/:id', { schema: { params: tapParamsSchema } }, (request) => ({
    id: request.params.id,
  }));
  app.get('/test/app-error', () => {
    throw new AppError(409, 'DEVICE_OFFLINE', 'ESP32 is offline', { since: 'boot' });
  });
  app.get('/test/app-error-no-details', () => {
    throw new AppError(409, 'SYSTEM_INACTIVE', 'System is inactive');
  });
  app.get('/test/crash', () => {
    throw new Error('boom: secret internal detail');
  });
  app.get(
    '/test/bad-response',
    { schema: { response: { 200: z.object({ ok: z.literal(true) }) } } },
    () => ({ ok: false }) as unknown as { ok: true },
  );
  return app;
}

let app: App | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** Parse an error response and check it has the common shape. */
function errorBody(payload: string) {
  return errorResponseSchema.parse(JSON.parse(payload));
}

describe('request validation', () => {
  it('returns 400 VALIDATION_ERROR with the issues for an invalid body', async () => {
    app = buildTestApp();
    const response = await app.inject({
      method: 'POST',
      url: '/test/body',
      payload: { durationSec: 'ten' },
    });
    expect(response.statusCode).toBe(400);
    const body = errorBody(response.payload);
    expect(body.error).toBe('VALIDATION_ERROR');
    expect(body.message).toBe('Invalid request body');
    expect(body.details?.issues).toEqual([
      expect.objectContaining({ path: '/durationSec', message: expect.any(String) as string }),
    ]);
  });

  it('accepts a valid body', async () => {
    app = buildTestApp();
    const response = await app.inject({
      method: 'POST',
      url: '/test/body',
      payload: { durationSec: 10 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ durationSec: 10 });
  });

  it('parses path params with the contract schema', async () => {
    app = buildTestApp();
    const ok = await app.inject({ method: 'GET', url: '/test/taps/3' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ id: 3 });

    const bad = await app.inject({ method: 'GET', url: '/test/taps/03' });
    expect(bad.statusCode).toBe(400);
    expect(errorBody(bad.payload)).toMatchObject({
      error: 'VALIDATION_ERROR',
      message: 'Invalid request params',
    });
  });

  it('returns 400 VALIDATION_ERROR for malformed JSON', async () => {
    app = buildTestApp();
    const response = await app.inject({
      method: 'POST',
      url: '/test/body',
      headers: { 'content-type': 'application/json' },
      payload: '{"durationSec":',
    });
    expect(response.statusCode).toBe(400);
    expect(errorBody(response.payload).error).toBe('VALIDATION_ERROR');
  });

  it('keeps the status of other client errors (415 unsupported content type)', async () => {
    app = buildTestApp();
    const response = await app.inject({
      method: 'POST',
      url: '/test/body',
      headers: { 'content-type': 'application/xml' },
      payload: '<durationSec>10</durationSec>',
    });
    expect(response.statusCode).toBe(415);
    expect(errorBody(response.payload).error).toBe('VALIDATION_ERROR');
  });
});

describe('AppError', () => {
  it('returns its status, code, message and details', async () => {
    app = buildTestApp();
    const response = await app.inject({ method: 'GET', url: '/test/app-error' });
    expect(response.statusCode).toBe(409);
    expect(errorBody(response.payload)).toEqual({
      error: 'DEVICE_OFFLINE',
      message: 'ESP32 is offline',
      details: { since: 'boot' },
    });
  });

  it('omits details when there are none', async () => {
    app = buildTestApp();
    const response = await app.inject({ method: 'GET', url: '/test/app-error-no-details' });
    expect(response.json()).toEqual({ error: 'SYSTEM_INACTIVE', message: 'System is inactive' });
  });
});

describe('unexpected errors', () => {
  it('returns 500 INTERNAL_ERROR without leaking the cause, and logs the cause', async () => {
    const log = logCollector();
    app = buildTestApp({ level: 'error', stream: log.stream });
    const response = await app.inject({ method: 'GET', url: '/test/crash' });

    expect(response.statusCode).toBe(500);
    expect(errorBody(response.payload)).toEqual({
      error: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(response.payload).not.toContain('secret');

    const logged = log.lines.find((line) => line.msg === 'request failed');
    expect(logged).toBeDefined();
    expect(JSON.stringify(logged)).toContain('boom: secret internal detail');
  });

  it('returns 500 INTERNAL_ERROR when a response does not match its schema', async () => {
    app = buildTestApp();
    const response = await app.inject({ method: 'GET', url: '/test/bad-response' });
    expect(response.statusCode).toBe(500);
    expect(errorBody(response.payload).error).toBe('INTERNAL_ERROR');
  });
});

describe('unknown routes', () => {
  it('returns 404 NOT_FOUND in the common error shape', async () => {
    app = buildTestApp();
    const response = await app.inject({ method: 'GET', url: '/nope' });
    expect(response.statusCode).toBe(404);
    expect(errorBody(response.payload)).toEqual({
      error: 'NOT_FOUND',
      message: 'Route GET /nope not found',
    });
  });
});

describe('caching', () => {
  const app = buildTestApp();
  afterAll(() => app.close());

  it.each([
    ['an answer', '/test/taps/1', 200],
    ['a refusal', '/test/app-error', 409],
    ['a crash', '/test/crash', 500],
    ['an unknown path', '/nope', 404],
  ])('forbids it for %s', async (_name, url, status) => {
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(status);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
