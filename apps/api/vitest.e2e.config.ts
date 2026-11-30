import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    // Every e2e suite of one isolation slot shares one Redis database, so the slot's queues are
    // emptied once before the first test file boots an app (docs/testing-guide.md §7).
    globalSetup: ['test/support/global-setup.ts'],
    // Boot a real Nest app against a throwaway database: give the hooks room, and keep the
    // deterministic test environment (telemetry stays off, no OTLP endpoint is contacted).
    env: { NODE_ENV: 'test' },
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
