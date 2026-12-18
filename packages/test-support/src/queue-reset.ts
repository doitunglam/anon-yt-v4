import { E2E_QUEUE_NAMES } from '@aio/agent-events';
import { Queue } from 'bullmq';
import { requireSlotRedisUrl } from './redis.js';

/**
 * The e2e queue reset (docs/testing-guide.md §7), owned once for every e2e entry point: the API
 * e2e `globalSetup` (`apps/api/test/support/global-setup.ts`) and the web e2e `globalSetup` and
 * `start-api.ts` (`apps/web/e2e/support/`) all clear the isolation slot's queues through this
 * module instead of carrying a copy each.
 *
 * The queue list stays in `@aio/agent-events`: that package owns the app's queues, so a queue added
 * to the app is added there once and this reset follows. The reset itself lives in this harness-only
 * package, because it needs `bullmq` and nothing the app runs should import it.
 */

/** Jobs removed per `obliterate` round; a leftover queue is small, so one round clears a slot. */
const OBLITERATE_BATCH = 1000;

/** The part of a BullMQ `Queue` a reset uses; the test seam below builds these instead of `Queue`. */
export interface QueueHandle {
  obliterate(options: { force: boolean; count: number }): Promise<unknown>;
  close(): Promise<void>;
}

/** Builds the client for one queue on the slot's connection (a real BullMQ queue by default). */
export type QueueFactory = (
  name: string,
  connection: { url: string; maxRetriesPerRequest: null },
) => QueueHandle;

export interface ResetE2eQueuesOptions {
  /**
   * Environment variable the refusal names. The API e2e layer reaches its slot through
   * `REDIS_URL` (the connection the app itself reads) while the web layer uses `E2E_REDIS_URL`.
   */
  source?: string;
  /**
   * Test seam: proves the slot guard runs before any client is built. Callers of the harness never
   * pass it, so a real run always clears through BullMQ.
   */
  createQueue?: QueueFactory;
}

function bullQueue(
  name: string,
  connection: { url: string; maxRetriesPerRequest: null },
): QueueHandle {
  return new Queue(name, { connection });
}

/**
 * Empties every queue of the isolation slot before a suite runs (docs/testing-guide.md §7).
 *
 * All e2e suites of a slot share one Redis database, so a job a previous suite left queued would
 * be drained by the next suite's worker into ITS throwaway database, and its counts and states
 * would depend on what ran before it. `obliterate` removes waiting, active, delayed, completed and
 * failed jobs and the queue's own keys, so the suite starts from an empty queue; it leaves no paused
 * flag behind either, so a later resume of a queue an earlier run paused stays a harmless no-op.
 *
 * The slot guard runs first: a run without an isolation slot fails here, before it creates a single
 * client, so nothing of another stack's queue is ever touched.
 */
export async function resetE2eQueues(
  redisUrl: string | undefined,
  options: ResetE2eQueuesOptions = {},
): Promise<void> {
  const { source = 'E2E_REDIS_URL', createQueue = bullQueue } = options;
  const url = requireSlotRedisUrl(redisUrl, source);
  for (const name of E2E_QUEUE_NAMES) {
    const queue = createQueue(name, { url, maxRetriesPerRequest: null });
    try {
      // `force` also removes a job a killed run left in `active`; nothing of this run has started.
      await queue.obliterate({ force: true, count: OBLITERATE_BATCH });
    } finally {
      await queue.close();
    }
  }
}
