import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { Queue } from 'bullmq';
import { e2eSlot } from './stack.js';

/**
 * The plan queue, held closed so a job the API just enqueued stays `queued` instead of being picked
 * up by the worker (`apps/web/e2e/support/series.ts` journeys 5). Real queue state, not a sleep.
 */

function planQueue(): Queue {
  return new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: e2eSlot().redisUrl, maxRetriesPerRequest: null },
  });
}

/** A queue paused by a journey that has not released it (yet). */
export interface PlanQueueHold {
  release(): Promise<void>;
}

/**
 * Pauses the plan queue through BullMQ's own API, so every plan job the API enqueues from now on
 * waits in Redis until `release()` resumes the queue for the real worker.
 *
 * `RowGate` (`holdSeriesRow` in `series.ts`) can only hold a run that already started — it blocks
 * on that run's first write. A run the owner starts *after* the click (a rework, a retry) has no
 * such write yet, so on a fast machine it drafts through to `proposed` before a journey can read the intermediate `drafting`.
 * Holding the queue closes that gap: the run is committed as `drafting` and its job is queued, so
 * the intermediate state is the series' real state for as long as the journey needs, and releasing
 * runs the very queue the worker drains. `pause()` returns only once Redis holds the pause, and
 * `resume()` moves the waiting jobs back, so nothing here waits on a clock.
 *
 * Call it after the run that must stay `drafting` has visibly started: the pause also holds *new*
 * jobs, so taking it first would stop that run from ever being picked up. Always release the hold —
 * a `finally` in the test — because the pause lives in Redis, not in the browser that ends.
 */
export async function holdPlanQueue(): Promise<PlanQueueHold> {
  const queue = planQueue();
  await queue.pause();

  let released = false;
  return {
    async release() {
      if (released) {
        return;
      }
      released = true;
      try {
        await queue.resume();
      } finally {
        await queue.close();
      }
    },
  };
}

/**
 * Resumes the plan queue if an earlier run left it paused. A journey that failed between
 * `holdPlanQueue()` and its `finally` can leave the pause in the slot's Redis, which would stall
 * every later journey in the slot: the next test's first plan job would never be picked up.
 *
 * Run once before a web e2e suite. It is a no-op on a queue that is not paused, and it never pauses.
 */
export async function resumeStalePlanQueue(): Promise<void> {
  const queue = planQueue();
  try {
    if (!(await queue.isPaused())) {
      return;
    }
    await queue.resume();
    console.log(`[web-e2e] resumed the plan queue a previous run left paused`);
  } finally {
    await queue.close();
  }
}
