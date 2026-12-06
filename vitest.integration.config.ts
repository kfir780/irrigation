import { defineConfig } from 'vitest/config';
import { integrationTestGlob, sourceResolve } from './vitest.shared.ts';

export default defineConfig({
  ...sourceResolve,
  test: {
    name: 'integration',
    environment: 'node',
    include: [`apps/*/src/${integrationTestGlob}`, `packages/*/src/${integrationTestGlob}`],
  },
});
