import { z } from 'zod';

const WorkerEnvSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
    NODE_ENV: z.string().optional(),
    WORKER_STEP_DELAY_MS: z.coerce.number().int().nonnegative().default(1500),
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
    WORKER_LOCK_DURATION_MS: z.coerce.number().int().positive().default(300_000),
    WORKER_DB_READY_TIMEOUT_MS: z.coerce.number().int().nonnegative().default(300_000),
    WORKER_ID: z.string().min(1).optional(),
    LOG_LEVEL: z.string().min(1).default('info'),
    OTEL_SERVICE_NAME: z.string().min(1).default('aio-worker'),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().min(1).optional(),
    OTEL_SDK_DISABLED: z
      .string()
      .optional()
      .transform((value) => value === 'true'),
  })
  // A lock shorter than 10s lets a live job be failed as stalled (REQ-series-021 M9, N5).
  .refine((data) => data.WORKER_LOCK_DURATION_MS >= 10_000, {
    message: 'WORKER_LOCK_DURATION_MS must be at least 10000',
    path: ['WORKER_LOCK_DURATION_MS'],
  });

export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  stepDelayMs: number;
  concurrency: number;
  lockDurationMs: number;
  /** How long startup waits for Postgres (its throwaway database may still be migrating). */
  dbReadyTimeoutMs: number;
  workerId: string;
  /** Pino level and OTel resource name the worker's logger and spans carry. */
  logLevel: string;
  serviceName: string;
  /** OTLP collector endpoint; telemetry stays off when it is unset or disabled. */
  otlpEndpoint?: string;
  otelDisabled: boolean;
  /** True under `NODE_ENV=test`: telemetry off even when an endpoint is configured. */
  testMode: boolean;
}

/**
 * The worker's single environment reader (AGENTS.md "No hard-coded config in app
 * code"): every `process.env` value the worker needs is parsed here, once, with
 * Zod. Nothing else in `apps/worker/src` reads the environment.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = WorkerEnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    stepDelayMs: parsed.WORKER_STEP_DELAY_MS,
    concurrency: parsed.WORKER_CONCURRENCY,
    lockDurationMs: parsed.WORKER_LOCK_DURATION_MS,
    dbReadyTimeoutMs: parsed.WORKER_DB_READY_TIMEOUT_MS,
    workerId: parsed.WORKER_ID ?? `worker-${process.pid}`,
    logLevel: parsed.LOG_LEVEL,
    serviceName: parsed.OTEL_SERVICE_NAME,
    otlpEndpoint: parsed.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelDisabled: parsed.OTEL_SDK_DISABLED,
    testMode: parsed.NODE_ENV === 'test',
  };
}
