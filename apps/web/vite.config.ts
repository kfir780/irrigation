import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { loadEnv, type ProxyOptions } from 'vite';
import { defineConfig } from 'vitest/config';
// By file, not by package name: Node loads this config and would need the contract to be built.
import {
  EVENTS_URL,
  HISTORY_URL,
  SCHEDULES_URL,
  SYSTEM_URL,
  TAPS_URL,
} from '../../packages/contract/src/paths.ts';
import { sourceResolve, unitTestExclude } from '../../vitest.shared.ts';

/** In development, Vite passes the API paths on to the backend, so both have one origin (no CORS). */
function backendProxy(mode: string): Record<string, ProxyOptions> {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const port = loadEnv(mode, repoRoot, 'PORT')['PORT'] ?? '8080'; // As in the backend's config.
  const backend: ProxyOptions = {
    target: `http://127.0.0.1:${port}`,
    // Vite keeps the browser's side open when the backend stops. Close it too, so that the app
    // reconnects at once, as it does without a proxy, and not only after the silence timeout.
    configure: (proxy) => {
      proxy.on('proxyRes', (backendResponse, _request, response) => {
        backendResponse.once('close', () => response.end());
      });
    },
  };
  return Object.fromEntries(
    [TAPS_URL, SCHEDULES_URL, SYSTEM_URL, EVENTS_URL, HISTORY_URL].map((path) => [path, backend]),
  );
}

export default defineConfig(({ mode }) => ({
  ...sourceResolve,
  plugins: [react()],
  server: { proxy: backendProxy(mode) },
  test: {
    name: 'web',
    environment: 'jsdom',
    setupFiles: ['./src/testing/setup.ts'],
    exclude: unitTestExclude,
    // Without this, MUI loads another build of Emotion than our code does, and so does not see
    // the right-to-left cache of AppTheme.
    server: { deps: { inline: [/@mui\//, /@emotion\//] } },
  },
}));
