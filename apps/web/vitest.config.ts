import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Tests exercise `@aio/video`'s current source, never a stale `dist` build (the app build keeps
    // the package exports).
    alias: {
      '@aio/video': fileURLToPath(new URL('../../packages/video/src/index.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    clearMocks: true,
    testTimeout: 15_000,
  },
});
