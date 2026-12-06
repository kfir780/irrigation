import { defaultClientConditions, defaultServerConditions, type UserConfig } from 'vite';
import { configDefaults } from 'vitest/config';

/**
 * Resolve workspace packages through their "source" export condition, so apps and
 * tests use packages/contract/src directly without building contract first.
 */
export const sourceResolve = {
  resolve: { conditions: ['source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['source', ...defaultServerConditions] } },
} satisfies UserConfig;

/** Integration tests (need Docker) run only via `pnpm test:integration`. */
export const integrationTestGlob = '**/*.integration.test.ts';

export const unitTestExclude = [...configDefaults.exclude, integrationTestGlob];
