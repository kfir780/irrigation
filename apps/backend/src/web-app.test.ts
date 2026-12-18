import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ERROR_CODES, errorResponseSchema } from '@irrigation/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type App } from './app.js';
import { registerWebApp, WebAppError } from './web-app.js';

const INDEX = '<!doctype html><title>irrigation</title>';
const SCRIPT = 'console.info("app");';

let dir: string;
let app: App;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'web-app-'));
  app = buildApp({ logger: false });
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

function writeBuild(): void {
  writeFileSync(join(dir, 'index.html'), INDEX);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), SCRIPT);
}

describe('registerWebApp', () => {
  beforeEach(() => {
    writeBuild();
    registerWebApp(app, dir);
  });

  it('serves index.html at / and tells the browser to check it every time', async () => {
    const response = await app.inject({ method: 'GET', url: '/' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.body).toBe(INDEX);
  });

  it('lets the browser keep hashed assets for a year', async () => {
    const response = await app.inject({ method: 'GET', url: '/assets/index-abc123.js' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/javascript/);
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.body).toBe(SCRIPT);
  });

  it.each(['/missing.js', '/assets/missing.js', '/taps/1', '/../package.json'])(
    'answers %s with the JSON 404',
    async (url) => {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(404);
      expect(errorResponseSchema.parse(response.json()).error).toBe(ERROR_CODES.NOT_FOUND);
    },
  );
});

it('fails at startup when the folder has no index.html', () => {
  expect(() => {
    registerWebApp(app, dir);
  }).toThrow(WebAppError);
});
