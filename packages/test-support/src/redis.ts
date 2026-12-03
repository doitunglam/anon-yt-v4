/**
 * The Redis side of an isolation slot (docs/testing-guide.md §7): which database a run may clear,
 * and the refusal that keeps a run off the developer's own stack.
 *
 * Both e2e entry points (API e2e and web e2e) read it from here, so the rule and its message live
 * once. `apps/api/test/e2e/queue-isolation.e2e-spec.ts` and `apps/web/e2e/queue-isolation.spec.ts`
 * prove the refusal through this function.
 */

/**
 * Redis database an e2e run connects to, read the way ioredis reads it: a URL without a path uses
 * db 0.
 */
export function redisDatabase(redisUrl: string): number {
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
 * instead. Every isolation slot names its own database, and the message never suggests a concrete
 * one: a slot's database is the coordinator's to assign, not a default to copy.
 */
export function requireSlotRedisUrl(redisUrl: string | undefined, source: string): string {
  const url = redisUrl?.trim();
  if (!url) {
    throw new Error(
      `${source} is required for e2e runs: set it to the isolation slot's Redis database URL (never db 0, the developer's own stack)`,
    );
  }
  if (redisDatabase(url) === 0) {
    throw new Error(
      `${source} points at Redis db 0, the developer's own stack: an e2e run may only clear the queues of its isolation slot's database (never db 0)`,
    );
  }
  return url;
}
