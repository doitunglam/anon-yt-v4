import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The Postgres/Redis suites (`.pg.test.ts`) boot a worker, open pools and take real row locks,
    // and `pnpm verify` runs every app's suite at once on one machine. On a loaded box a test that
    // is correct can still take longer than the 5 s default and time out mid-race, so give a test
    // room to finish; a genuine hang still fails, it just fails on its own terms.
    testTimeout: 30_000,
    exclude: [...configDefaults.exclude, 'test/**'],
  },
});
