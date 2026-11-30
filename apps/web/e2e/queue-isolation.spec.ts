import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { expect, test } from '@playwright/test';
import { Queue } from 'bullmq';
import { requireSlotRedisUrl } from './support/queue-reset.js';
import { e2eSlot } from './support/stack.js';

/**
 * Every web e2e suite on an isolation slot shares one Redis database
 * (docs/testing-guide.md §7), so before this run started, `e2e/support/global-setup.ts` (and
 * `start-api.ts`, which runs before Playwright's web servers) emptied the slot's queues. A job an
 * earlier suite left queued would otherwise be drained by this run's worker into THIS run's
 * throwaway database.
 *
 * These tests read the slot's queue as a whole, so they cannot run beside a journey that enqueues
 * into it: Playwright's `queue-isolation` project (`playwright.config.ts`) holds this file alone
 * and runs it before the journeys, which depend on it. That keeps the assertion about what the
 * entry point left behind, whatever journeys the layer grows to and however many workers it runs.
 */
function slotQueue(): Queue {
  return new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: e2eSlot().redisUrl, maxRetriesPerRequest: null },
  });
}

test.describe('web e2e queue isolation', () => {
  test('starts the run on the empty queue its entry point left on the slot', async () => {
    const queue = slotQueue();
    try {
      expect(await queue.getJobCounts()).toMatchObject({
        waiting: 0,
        active: 0,
        delayed: 0,
        completed: 0,
        failed: 0,
      });
    } finally {
      await queue.close();
    }
  });

  test('refuses the developer Redis database', () => {
    expect(() => requireSlotRedisUrl('redis://127.0.0.1:16379', 'E2E_REDIS_URL')).toThrow(/db 0/);
    expect(() => requireSlotRedisUrl(undefined, 'E2E_REDIS_URL')).toThrow(/required for e2e runs/);
  });
});
