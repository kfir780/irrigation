import { defineProject } from 'vitest/config';
import { sourceResolve, unitTestExclude } from '../../vitest.shared.ts';

export default defineProject({
  ...sourceResolve,
  test: {
    name: 'backend',
    environment: 'node',
    exclude: unitTestExclude,
  },
});
