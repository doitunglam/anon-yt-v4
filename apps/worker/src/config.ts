import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load monorepo root .env if present (does not override already-set env vars)
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
dotenv.config({ quiet: true });

const WorkerEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  WORKER_STEP_DELAY_MS: z.coerce.number().int().nonnegative().default(1500),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  WORKER_LOCK_DURATION_MS: z.coerce.number().int().positive().default(300_000),
  WORKER_ID: z.string().min(1).optional(),
}).refine(
  (data) => data.WORKER_LOCK_DURATION_MS >= 10000,
  { message: 'WORKER_LOCK_DURATION_MS must be at least 10000' }
);

export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  stepDelayMs: number;
  concurrency: number;
  lockDurationMs: number;
  workerId: string;
}

export function loadWorkerConfig(
  env: NodeJS.ProcessEnv = process.env,
): WorkerConfig {
  const parsed = WorkerEnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    stepDelayMs: parsed.WORKER_STEP_DELAY_MS,
    concurrency: parsed.WORKER_CONCURRENCY,
    lockDurationMs: parsed.WORKER_LOCK_DURATION_MS,
    workerId: parsed.WORKER_ID ?? `worker-${process.pid}`,
  };
}

export function parseRedisConnection(redisUrl: string): {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db?: number;
  maxRetriesPerRequest: null;
} {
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
