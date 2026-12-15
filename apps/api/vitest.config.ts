import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Drops the run's retired throwaway databases at the end, and a killed run's at the start.
    globalSetup: ['src/testing/pg-test-db.global-setup.ts'],
    // The API e2e layer (`test/**/*.e2e-spec.ts`) boots a real app and runs through
    // `vitest.e2e.config.ts`; it must not run in the unit suite.
    exclude: [...configDefaults.exclude, 'test/**'],
  },
});
