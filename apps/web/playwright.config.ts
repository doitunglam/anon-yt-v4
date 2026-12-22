import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { e2eSlot, repoRoot, stackEnv } from './e2e/support/stack.js';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const slot = e2eSlot();
const env = stackEnv(slot);

/**
 * Web e2e (docs/testing-guide.md §6): real API, worker, and web on the isolation-slot ports,
 * against a throwaway Postgres database and slot Redis. `e2e/support/start-api.ts` creates and
 * migrates the database before the API boots and drops it once the API exits, so a run never
 * touches the developer's `app` database.
 *
 * The domain agent always answers through the deterministic `FakeListChatModel`
 * (`packages/domain-agent/src/subgraphs`); a run never calls a paid LLM provider.
 *
 * One worker everywhere: every spec file shares the run's single throwaway database and takes the
 * slot's Postgres advisory lock (`e2e/support/fixtures.ts`), so the journeys are serialised by that
 * lock anyway. Parallel workers only queue on it, and the queueing shows up as advisory-lock and
 * animation-stability timeouts at the 30s budget instead of as extra speed.
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  // The global setup empties the slot's queues and then resumes a plan queue a previous run left
  // paused in the slot's Redis (`support/queue.ts`), so a journey that died between
  // `holdPlanQueue()` and its `finally` cannot stall the next suite.
  globalSetup: './e2e/support/global-setup.ts',
  globalTeardown: './e2e/support/global-teardown.ts',
  // In CI the built-in `github` reporter adds failure annotations to the pull request; the HTML
  // report is published to R2 by .github/workflows/ci.yml and linked from the PR.
  reporter: [
    ...(process.env.CI ? [['github'] as const] : []),
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: slot.webUrl,
    trace: 'on-first-retry',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      // The run-boundary check (docs/testing-guide.md §7) reads the slot's queue as a whole, so it
      // runs alone, before any journey: `queue-isolation.spec.ts` asserts the queue this run
      // started on is still the empty one the entry point left, and a journey running beside it
      // would enqueue into that same queue. `dependencies` makes every journey project wait for
      // this one, and its own single worker means no two of its files overlap.
      name: 'queue-isolation',
      testMatch: /queue-isolation\.spec\.ts/,
      workers: 1,
    },
    {
      name: 'video',
      testMatch: /video-.*\.spec\.ts/,
      workers: 1,
      dependencies: ['queue-isolation'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium',
      testIgnore: [/queue-isolation\.spec\.ts/, /video-.*\.spec\.ts/],
      dependencies: ['queue-isolation'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      // Creates and migrates the throwaway database, then boots the NestJS API on the slot port.
      name: 'api',
      command: 'pnpm exec tsx e2e/support/start-api.ts',
      cwd: appDir,
      url: `${slot.apiUrl}/health`,
      env,
      timeout: 180_000,
      reuseExistingServer: !process.env.CI,
      stdout: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 20_000 },
    },
    {
      // BullMQ worker: no HTTP endpoint, ready once it logs `worker ready` (pino JSON on stdout),
      // and nothing to reuse because it exposes no URL.
      name: 'worker',
      command: 'pnpm --filter @aio/worker dev',
      cwd: repoRoot,
      wait: { stdout: /worker ready/ },
      env,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
    },
    {
      name: 'web',
      // Vite's own binary, so a SIGTERM during teardown stops the server instead of failing a
      // package-manager wrapper.
      command: 'node_modules/.bin/vite --strictPort',
      cwd: appDir,
      url: slot.webUrl,
      env: {
        WEB_PORT: String(slot.webPort),
        VITE_API_URL: slot.apiUrl,
      },
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
      stdout: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
  ],
});
