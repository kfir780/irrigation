import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { sourceResolve, unitTestExclude } from '../../vitest.shared.ts';

export default defineConfig({
  ...sourceResolve,
  plugins: [react()],
  test: {
    name: 'web',
    environment: 'jsdom',
    setupFiles: ['./src/testing/setup.ts'],
    exclude: unitTestExclude,
    // Without this, MUI loads another build of Emotion than our code does, and so does not see
    // the right-to-left cache of AppTheme.
    server: { deps: { inline: [/@mui\//, /@emotion\//] } },
  },
});
