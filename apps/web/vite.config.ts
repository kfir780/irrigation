import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { sourceResolve, unitTestExclude } from '../../vitest.shared.ts';

export default defineConfig({
  ...sourceResolve,
  plugins: [react()],
  test: {
    name: 'web',
    environment: 'node',
    exclude: unitTestExclude,
  },
});
