import { configDefaults, defineConfig } from 'vitest/config';

/**
 * API e2e (`docs/testing-guide.md` §6, §7).
 *
 * Two projects, because one file reads the isolation slot's queues as a whole:
 *
 * - `e2e` runs every other suite in parallel, as before. Each file boots its own app against its
 *   own throwaway database, so nothing but Redis is shared.
 * - `queue-isolation` runs `test/e2e/queue-isolation.e2e-spec.ts` alone, after the parallel batch has
 *   finished (`sequence.groupOrder`), with `fileParallelism: false`. That file has to observe the
 *   slot's `agent-jobs` queue as a whole (a leftover job it seeds, then the entry point's clear of
 *   it), and every other suite shares that queue: a sibling file enqueues its own jobs, and a
 *   clear a sibling runs at a run boundary empties the queue mid-test. Running it in its own,
 *   later group means no other file touches the queue while it asserts, whatever file count or
 *   parallelism the suite grows to, without weakening what it proves: the real queue, on the real
 *   connection, through the real entry point (`test/support/global-setup.ts`).
 *
 * The root `globalSetup` below is not inherited per project (Vitest runs it once per run), so the
 * slot's queues are still emptied exactly once, before the first file boots an app.
 */
export default defineConfig({
  test: {
    // The second entry drops the run's retired throwaway databases at the end, and a killed run's at
    // the start (src/testing/pg-test-db.ts).
    globalSetup: ['test/support/global-setup.ts', 'src/testing/pg-test-db.global-setup.ts'],
    // Boot a real Nest app against a throwaway database: give the hooks room, and keep the
    // deterministic test environment (telemetry stays off, no OTLP endpoint is contacted).
    env: { NODE_ENV: 'test' },
    hookTimeout: 60_000,
    testTimeout: 30_000,
    projects: [
      {
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.e2e-spec.ts'],
          exclude: [
            ...configDefaults.exclude,
            'test/e2e/queue-isolation.e2e-spec.ts',
            'test/e2e/video.e2e-spec.ts',
            'test/e2e/video-jobs-guard.e2e-spec.ts',
          ],
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          name: 'video-queue-e2e',
          include: ['test/e2e/video.e2e-spec.ts', 'test/e2e/video-jobs-guard.e2e-spec.ts'],
          // Both files assert on the shared singleton `episode-admit` jobId on Redis.
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
      {
        test: {
          name: 'queue-isolation',
          include: ['test/e2e/queue-isolation.e2e-spec.ts'],
          // One file, and no sibling: nothing else may run while the queue is being read.
          fileParallelism: false,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
