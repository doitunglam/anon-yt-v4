import { e2eSlot } from './stack.js';
import { resumeStaleAssistantQueue } from './assistant.js';
import { resetE2eQueues } from './queue-reset.js';
import { resumeStalePlanQueue } from './queue.js';

/**
 * Playwright global setup: before a suite starts, empty the one piece of state a journey holds
 * outside Postgres. The queues live in the slot's Redis, which every e2e suite on the slot shares,
 * so a job a previous suite left queued would be drained by this suite's worker into THIS suite's
 * throwaway database — counts and states would depend on what ran before it
 * (docs/testing-guide.md §7).
 *
 * This is the suite-level entry point: it also refuses Redis db 0 (the owner's `pnpm dev` stack).
 * `start-api.ts` clears the same queues earlier, before it creates the run's database and boots the
 * API, because Playwright starts its web servers before global setup and the worker would otherwise
 * be able to drain a leftover into the fresh database first.
 *
 * The two recoveries are composed in this order, and the order matters: the clear runs first,
 * because `obliterate` removes the queue's keys — including the paused flag — so a run that died
 * between `holdPlanQueue()` / `holdAssistantQueue()` and its `finally` is already recovered by
 * the clear. The resumes stay after it as a safety net for a queue that is somehow paused without
 * holding jobs the clear would have removed: resuming a queue that is not paused is a no-op, so
 * the pair never undoes itself.
 */
export default async function globalSetup(): Promise<void> {
  await resetE2eQueues(e2eSlot().redisUrl);
  console.log(`[web-e2e] cleared the queues of isolation slot ${e2eSlot().databasePrefix}`);
  await resumeStalePlanQueue();
  await resumeStaleAssistantQueue();
}
