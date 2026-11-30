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
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // One worker, locally and in CI. Every journey takes the slot's `slotDatabaseLock` fixture
  // (`e2e/support/fixtures.ts`), which holds a Postgres advisory lock for the test's whole
  // lifetime, so a second worker can only ever wait — and with this many spec files that wait
  // outgrows the 30s test timeout, so a journey fails while it is still setting up its lock. A
  // journey that seeds the whole database (the Playbook library sorts by run) also races the one
  // that is running.
  workers: 1,
  // The global setup empties the slot's queues and then resumes a plan queue a previous run left
  // paused in the slot's Redis (`support/queue.ts`), so a journey that died between
  // `holdPlanQueue()` and its `finally` cannot stall the next suite.
  globalSetup: './e2e/support/global-setup.ts',
  globalTeardown: './e2e/support/global-teardown.ts',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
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
      name: 'chromium',
      testIgnore: /queue-isolation\.spec\.ts/,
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
