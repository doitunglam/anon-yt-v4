/**
 * BullMQ connection options derived from a Redis URL. The API queue adapter and
 * the worker both hand `new Queue` / `new Worker` a `connection` shaped this way,
 * so the URL → options mapping lives once here instead of being copied.
 */
export interface RedisConnectionOptions {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db?: number;
  maxRetriesPerRequest: null;
}

export function parseRedisConnection(redisUrl: string): RedisConnectionOptions {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\//, '');
  const db = dbPath ? Number.parseInt(dbPath, 10) : undefined;

  return {
    host: parsed.hostname,
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    password: parsed.password || undefined,
    username: parsed.username || undefined,
    db: Number.isInteger(db) ? db : undefined,
    maxRetriesPerRequest: null,
  };
}
