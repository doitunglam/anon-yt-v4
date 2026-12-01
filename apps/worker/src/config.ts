import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load monorepo root .env if present (does not override already-set env vars)
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
dotenv.config({ quiet: true });

const WorkerEnvSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
    WORKER_STEP_DELAY_MS: z.coerce.number().int().nonnegative().default(1500),
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
    WORKER_LOCK_DURATION_MS: z.coerce.number().int().positive().default(300_000),
    WORKER_ID: z.string().min(1).optional(),
    API_URL: z.string().min(1).default('http://127.0.0.1:4101'),
    MEDIA_DIR: z.string().min(1).default('./.media'),
    TTS_ADAPTER: z.enum(['fake']).default('fake'),
    VIDEO_RENDERER: z.enum(['remotion', 'fake']).default('fake'),
    EPISODE_OUTSIDE_POLL_MS: z.coerce.number().int().positive().default(30_000),
    EPISODE_SWEEP_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
    EPISODE_DEAD_AFTER_MS: z.coerce.number().int().positive().default(600_000),
    // BullMQ key prefix: unset keeps BullMQ's own `bull`, so production keys never move. A test run
    // or an isolation slot sets its own so two stacks on one Redis server cannot steal each other's
    // jobs (docs/testing-guide.md §7, isolated test data).
    QUEUE_PREFIX: z.string().trim().min(1).optional(),
  })
  .refine((data) => data.WORKER_LOCK_DURATION_MS >= 10000, {
    message: 'WORKER_LOCK_DURATION_MS must be at least 10000',
  });

export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  stepDelayMs: number;
  concurrency: number;
  lockDurationMs: number;
  workerId: string;
  apiUrl: string;
  mediaDir: string;
  ttsAdapter: 'fake';
  videoRenderer: 'remotion' | 'fake';
  episodeOutsidePollMs: number;
  episodeSweepIntervalMs: number;
  episodeDeadAfterMs: number;
  /** BullMQ key prefix for every queue this worker opens (`bull` when unset). */
  queuePrefix: string;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = WorkerEnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    stepDelayMs: parsed.WORKER_STEP_DELAY_MS,
    concurrency: parsed.WORKER_CONCURRENCY,
    lockDurationMs: parsed.WORKER_LOCK_DURATION_MS,
    workerId: parsed.WORKER_ID ?? `worker-${process.pid}`,
    apiUrl: parsed.API_URL,
    mediaDir: parsed.MEDIA_DIR,
    ttsAdapter: parsed.TTS_ADAPTER,
    videoRenderer: parsed.VIDEO_RENDERER,
    episodeOutsidePollMs: parsed.EPISODE_OUTSIDE_POLL_MS,
    episodeSweepIntervalMs: parsed.EPISODE_SWEEP_INTERVAL_MS,
    episodeDeadAfterMs: parsed.EPISODE_DEAD_AFTER_MS,
    queuePrefix: parsed.QUEUE_PREFIX ?? 'bull',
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
