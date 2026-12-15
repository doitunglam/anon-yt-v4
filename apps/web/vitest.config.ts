import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * turbo runs the api, worker and web suites at once, and Vitest defaults each to (cores - 1)
 * workers: ~45 test processes on 16 cores made CPU-bound tests 7x slower than alone. A third of
 * the cores each keeps the total within the machine; `TEST_MAX_WORKERS` overrides it.
 */
const maxWorkers =
  Number(process.env.TEST_MAX_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 3));

export default defineConfig({
  plugins: [react()],
  test: {
    maxWorkers,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    clearMocks: true,
    testTimeout: 15_000,
  },
});
