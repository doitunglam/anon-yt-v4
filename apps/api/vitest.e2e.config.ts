import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    // Boot a real Nest app against a throwaway database: give the hooks room, and keep the
    // deterministic test environment (telemetry stays off, no OTLP endpoint is contacted).
    env: { NODE_ENV: 'test' },
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
