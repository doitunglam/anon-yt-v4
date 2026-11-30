import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { Queue } from 'bullmq';

/**
 * Every BullMQ queue the app uses, so an e2e entry point clears all of them from one list. A queue
 * added for the app is added here once (the name itself comes from `@aio/agent-events`).
 */
export const E2E_QUEUES = [AGENT_JOBS_QUEUE] as const;

/** Jobs removed per `obliterate` round; a leftover queue is small, so one round clears a slot. */
const OBLITERATE_BATCH = 1000;

/**
 * Redis database an e2e run connects to, read the way ioredis reads it: a URL without a path uses
 * db 0.
 */
function redisDatabase(redisUrl: string): number {
  const path = new URL(redisUrl).pathname.replace(/^\//, '');
  if (path === '') {
    return 0;
  }
  const database = Number.parseInt(path, 10);
  if (!Number.isInteger(database) || database < 0) {
    throw new Error(`Invalid Redis database in "${redisUrl}": expected a number after the /`);
  }
  return database;
}

/**
 * The connection an e2e run may clear, or a refusal. Redis db 0 is the developer's own `pnpm dev`
 * stack (`REDIS_URL` in `.env`): clearing it would destroy jobs of a running app, so a run refuses
 * instead. Every isolation slot names its own database (db 8, db 9, …).
 */
export function requireSlotRedisUrl(redisUrl: string | undefined, source: string): string {
  const url = redisUrl?.trim();
  if (!url) {
    throw new Error(
      `${source} is required for e2e runs: set it to the isolation slot's Redis database (for example redis://127.0.0.1:16379/9)`,
    );
  }
  if (redisDatabase(url) === 0) {
    throw new Error(
      `${source} points at Redis db 0, the developer's own stack: an e2e run may only clear the queues of its isolation slot's database (for example redis://127.0.0.1:16379/9)`,
    );
  }
  return url;
}

/**
 * Empties every queue of the isolation slot before a run (docs/testing-guide.md §7).
 *
 * All e2e suites of a slot share one Redis database, so a job a previous suite left queued would be
 * drained by the next suite's worker into ITS throwaway database, and its counts and states would
 * depend on what ran before it. `obliterate` removes waiting, active, delayed, completed and failed
 * jobs and the queue's own keys, so the run starts from an empty queue. It also leaves no paused
 * flag behind, so the "resume a paused queue" recovery a later branch runs after this clear stays a
 * harmless no-op whatever the order.
 */
export async function resetE2eQueues(redisUrl: string | undefined): Promise<void> {
  const url = requireSlotRedisUrl(redisUrl, 'REDIS_URL');
  for (const name of E2E_QUEUES) {
    const queue = new Queue(name, {
      connection: { url, maxRetriesPerRequest: null },
    });
    try {
      // `force` also removes a job a killed run left in `active`; nothing of this run has started.
      await queue.obliterate({ force: true, count: OBLITERATE_BATCH });
    } finally {
      await queue.close();
    }
  }
}
