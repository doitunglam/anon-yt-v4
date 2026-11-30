import { randomUUID } from 'node:crypto';
import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/infrastructure/config.js';
import globalSetup from './support/global-setup.js';
import { requireSlotRedisUrl } from './support/queue-reset.js';

/**
 * Every e2e suite of one isolation slot shares one Redis database (docs/testing-guide.md §7), so a
 * job a previous suite left queued would be drained by this suite's worker into THIS suite's
 * throwaway database: its counts and states would depend on what ran before it on the slot.
 *
 * The API e2e entry point (`test/support/global-setup.ts`, wired through `vitest.e2e.config.ts`)
 * therefore clears the slot's queues before any test runs. These tests drive that setup themselves,
 * against the same connection the app uses, so the clear is proved on the real queue instead of
 * being assumed from the config.
 *
 * This file reads the queue as a whole, so it runs in its own sequential Vitest project
 * (`vitest.e2e.config.ts`, project `queue-isolation`, after the parallel batch): a sibling file
 * enqueues its own jobs, and a clear a sibling runs at a run boundary empties the queue too, so
 * neither a total `waiting` count nor "the queue stayed untouched" can be asserted while one runs.
 * The seeded leftover is therefore identified by its own job id, and what is proved is unchanged:
 * a job waiting on the slot's queue before the entry point runs is gone afterwards.
 */
function slotQueue(): Queue {
  return new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: loadConfig().redisUrl, maxRetriesPerRequest: null },
  });
}

describe('e2e queue isolation', () => {
  it('leaves the slot queue empty, so a leftover job never reaches the suite that runs next', async () => {
    const queue = slotQueue();
    // Unique per test, so the leftover cannot be the completed one an earlier run of this test left.
    const leftoverId = `leftover-run-start-${randomUUID()}`;
    try {
      // Exactly the leftovers the isolation defect is about: a job a previous suite enqueued and
      // never had drained, still waiting on the slot's queue when this suite starts.
      await queue.add(
        'start',
        { kind: 'start', runId: 'leftover-run', prompt: 'a job an earlier suite left queued' },
        { jobId: leftoverId },
      );
      const leftover = await queue.getJob(leftoverId);
      expect(await leftover?.getState()).toBe('waiting');

      // The entry point itself, not just the helper it calls: a leftover of the suite before this
      // one is gone before the first test.
      await globalSetup();

      expect(await queue.getJob(leftoverId)).toBeUndefined();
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

  it('refuses the developer Redis database and accepts an isolation slot database', () => {
    expect(() => requireSlotRedisUrl('redis://127.0.0.1:16379', 'REDIS_URL')).toThrow(/db 0/);
    expect(() => requireSlotRedisUrl('redis://127.0.0.1:16379/0', 'REDIS_URL')).toThrow(/db 0/);
    expect(requireSlotRedisUrl('redis://127.0.0.1:16379/8', 'REDIS_URL')).toBe(
      'redis://127.0.0.1:16379/8',
    );
  });
});
