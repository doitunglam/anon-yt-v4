import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Drops the run's retired throwaway databases at the end, and a killed run's at the start.
    globalSetup: ['src/testing/pg-test-db.global-setup.ts'],
  },
});
