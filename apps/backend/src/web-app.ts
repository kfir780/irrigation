import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { App } from './app.js';

/** Vite puts the built files, with a content hash in each name, in this folder. */
const HASHED_ASSETS = /[\\/]assets[\\/]/;

/** A hashed file never changes: a new build has a new name. */
const CACHE_HASHED = 'public, max-age=31536000, immutable';
/** The rest (index.html, manifest, icons) is checked every time, or a phone keeps an old build. */
const CACHE_CHECK = 'no-cache';

export class WebAppError extends Error {
  override readonly name = 'WebAppError';
}

/**
 * Serve the built web app from `dir` (DESIGN.md §5, Web app client): index.html at `/`, the
 * asset files, the manifest and the icons. Screens are in the URL's hash, so no other path needs index.html. Routes are made
 * for the files found now, so every other path still gets the JSON 404.
 */
export function registerWebApp(app: App, dir: string): void {
  if (!existsSync(join(dir, 'index.html'))) {
    // Fail at startup, not with a 404 on the phone.
    throw new WebAppError(`WEB_DIST_DIR has no index.html: ${dir}`);
  }
  void app.register(fastifyStatic, {
    root: dir,
    wildcard: false,
    cacheControl: false,
    setHeaders: (reply, path) => {
      reply.header('cache-control', HASHED_ASSETS.test(path) ? CACHE_HASHED : CACHE_CHECK);
    },
  });
}
