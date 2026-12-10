import { e2eSlot } from './stack.js';
import { resetE2eQueues } from './queue-reset.js';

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
 * A later branch resumes a queue an earlier run left paused. That recovery belongs right after
 * this clear, in this function: `obliterate` leaves no paused flag behind, so resuming an unpaused
 * queue stays a no-op instead of undoing the pause a clear had just taken.
 */
export default async function globalSetup(): Promise<void> {
  await resetE2eQueues(e2eSlot().redisUrl);
  console.log(`[web-e2e] cleared the queues of isolation slot ${e2eSlot().databasePrefix}`);
}
