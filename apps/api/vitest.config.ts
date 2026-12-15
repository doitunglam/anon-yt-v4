import { availableParallelism } from 'node:os';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * turbo runs the api, worker and web suites at once, and Vitest defaults each to (cores - 1)
 * workers: ~45 test processes on 16 cores made CPU-bound tests 7x slower than alone. A third of
 * the cores each keeps the total within the machine; `TEST_MAX_WORKERS` overrides it.
 */
const maxWorkers =
  Number(process.env.TEST_MAX_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 3));

export default defineConfig({
  test: {
    maxWorkers,
    include: ['src/**/*.test.ts'],
    // Drops the run's retired throwaway databases at the end, and a killed run's at the start.
    globalSetup: ['src/testing/pg-test-db.global-setup.ts'],
    // The API e2e layer (`test/**/*.e2e-spec.ts`) boots a real app and runs through
    // `vitest.e2e.config.ts`; it must not run in the unit suite.
    exclude: [...configDefaults.exclude, 'test/**'],
  },
});
