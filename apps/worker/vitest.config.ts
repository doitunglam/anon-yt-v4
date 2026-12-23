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
    // Drops the run's retired throwaway databases at the end, and a killed run's at the start.
    globalSetup: ['src/testing/pg-test-db.global-setup.ts'],
    include: ['src/**/*.test.ts'],
    // The Postgres/Redis suites (`.pg.test.ts`) boot a worker, open pools and take real row locks,
    // and `pnpm verify` runs every app's suite at once on one machine. On a loaded box a test that
    // is correct can still take longer than the 5 s default and time out mid-race, so give a test
    // room to finish; a genuine hang still fails, it just fails on its own terms.
    testTimeout: 30_000,
    exclude: [...configDefaults.exclude, 'test/**'],
  },
});
