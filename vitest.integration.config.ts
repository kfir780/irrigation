import { defineConfig } from 'vitest/config';
import { integrationTestGlob, sourceResolve } from './vitest.shared.ts';

export default defineConfig({
  ...sourceResolve,
  test: {
    name: 'integration',
    environment: 'node',
    include: [`apps/*/src/${integrationTestGlob}`, `packages/*/src/${integrationTestGlob}`],
    // Real Docker, MQTT and HTTP: the first run also pulls the Mosquitto image.
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
