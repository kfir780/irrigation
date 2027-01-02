import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type App } from './app.js';
import { registerWebApp } from './web-app.js';

// The real production build of the web app, served as on the Pi: everything that a phone needs to
// install it must be there.

const WEB = fileURLToPath(new URL('../../web', import.meta.url));
const manifestSchema = z.object({
  start_url: z.string(),
  icons: z.array(
    z.object({ src: z.string(), sizes: z.string(), type: z.string(), purpose: z.string() }),
  ),
});

let dir: string;
let app: App;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'web-build-'));
  const vite = join(WEB, 'node_modules', 'vite', 'bin', 'vite.js');
  execFileSync(process.execPath, [vite, 'build', '--outDir', dir, '--emptyOutDir'], {
    cwd: WEB,
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: 'pipe',
  });
  app = buildApp({ logger: false });
  registerWebApp(app, dir);
}, 120_000);
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Checks that the file is there and is asked for again every time, so that changes arrive. */
async function get(url: string, contentType: RegExp) {
  const response = await app.inject({ method: 'GET', url });
  expect(response.statusCode, url).toBe(200);
  expect(response.headers['content-type'], url).toMatch(contentType);
  expect(response.headers['cache-control'], url).toBe('no-cache');
  return response;
}

/** Width and height, from the header of a PNG file. */
function pngSize(file: Buffer): string {
  expect(file.subarray(1, 4).toString()).toBe('PNG');
  return `${String(file.readUInt32BE(16))}x${String(file.readUInt32BE(20))}`;
}

it('serves the manifest and every icon in it', async () => {
  const response = await get('/manifest.webmanifest', /^application\/manifest\+json/);
  const { start_url, icons } = manifestSchema.parse(response.json());
  await get(start_url, /^text\/html/);
  // What Chrome needs to install the app, and one that Android may cut into a circle.
  expect(icons.map(({ sizes, purpose }) => [sizes, purpose])).toEqual([
    ['192x192', 'any'],
    ['512x512', 'any'],
    ['512x512', 'maskable'],
  ]);
  for (const { src, sizes, type } of icons) {
    expect(type).toBe('image/png');
    const icon = await get(src, /^image\/png/);
    expect(pngSize(icon.rawPayload), src).toBe(sizes);
  }
});

it('serves everything that index.html links to', async () => {
  const { body } = await get('/', /^text\/html/);
  const link = (rel: string) => new RegExp(`<link rel="${rel}" href="([^"]+)"`).exec(body)?.[1];
  expect(link('manifest')).toBe('/manifest.webmanifest');
  await get(link('icon') ?? '', /^image\/svg\+xml/);
  const appleIcon = await get(link('apple-touch-icon') ?? '', /^image\/png/);
  expect(pngSize(appleIcon.rawPayload)).toBe('180x180');
  // The app finds its build, and a newer one, by this script (apps/web/src/update).
  const script = /<script type="module"[^>]* src="([^"]+)"/.exec(body)?.[1] ?? '';
  expect(script).toMatch(/^\/assets\/index-[\w-]+\.js$/);
  const response = await app.inject({ method: 'GET', url: script });
  expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
});

it('answers that an unchanged manifest did not change, still to be asked for every time', async () => {
  const url = '/manifest.webmanifest';
  const { etag } = (await app.inject({ method: 'GET', url })).headers;
  const again = await app.inject({ method: 'GET', url, headers: { 'if-none-match': etag } });
  expect(again.statusCode).toBe(304);
  expect(again.headers['cache-control']).toBe('no-cache');
});
