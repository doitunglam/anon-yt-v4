import { resolve } from 'node:path';
import { queuePrefixFromEnv } from '@aio/agent-events';
import dotenv from 'dotenv';
import { z } from 'zod';

const PortSchema = z.coerce
  .number()
  .int()
  .min(1, 'Port must be between 1 and 65535')
  .max(65535, 'Port must be between 1 and 65535');

const optionalNonEmptyString = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

const ApiEnvSchema = z.object({
  MEDIA_DIR: z.string().min(1).default('./.media'),
  API_PORT: PortSchema,
  WEB_PORT: PortSchema,
  WEB_ORIGIN: optionalNonEmptyString.refine((value) => {
    if (value === undefined) return true;
    try {
      const url = new URL(value);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
    } catch {
      return false;
    }
  }, 'WEB_ORIGIN must be an HTTP(S) origin without a path'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(15_000).max(30_000).default(25_000),
  NODE_ENV: z.string().optional(),
  LOG_LEVEL: optionalNonEmptyString.default('info'),
  OTEL_SERVICE_NAME: optionalNonEmptyString.default('aio-api'),
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalNonEmptyString,
  OTEL_SDK_DISABLED: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  QUEUE_PREFIX: optionalNonEmptyString,
  npm_package_version: optionalNonEmptyString.default('0.0.1'),
});

/**
 * Env loading is a call, never an import-time side effect (AGENTS.md → Reuse Before You Write):
 * `loadConfig()` loads the monorepo root `.env` on first use when reading `process.env`, so
 * importing this module never mutates `process.env`.
 */
let envLoaded = false;

function loadEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  dotenv.config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });
}

export interface ApiConfig {
  mediaDir: string;
  port: number;
  webPort: number;
  corsOrigins: string[];
  databaseUrl: string;
  redisUrl: string;
  wsHeartbeatIntervalMs: number;
  version: string;
  /** Pino level and OTel resource name the API's logger and spans carry. */
  logLevel: string;
  serviceName: string;
  /** OTLP collector endpoint; telemetry stays off when it is unset or disabled. */
  otlpEndpoint?: string;
  otelDisabled: boolean;
  /** True under `NODE_ENV=test`: telemetry off even when an endpoint is configured. */
  testMode: boolean;
  /** BullMQ key prefix for every queue this process enqueues onto (`bull` when unset). */
  queuePrefix: string;
}

/**
 * The API's single environment reader (AGENTS.md "No hard-coded config in app code"): every
 * `process.env` value the API needs is parsed here, once, with Zod. Nothing else in production
 * `apps/api/src` reads `process.env`.
 */
export function loadConfig(env?: NodeJS.ProcessEnv): ApiConfig {
  if (!env) {
    loadEnv();
  }
  const parsed = ApiEnvSchema.parse(env ?? process.env);

  return {
    mediaDir: parsed.MEDIA_DIR,
    port: parsed.API_PORT,
    webPort: parsed.WEB_PORT,
    corsOrigins: parsed.WEB_ORIGIN
      ? [parsed.WEB_ORIGIN]
      : [`http://localhost:${parsed.WEB_PORT}`, `http://127.0.0.1:${parsed.WEB_PORT}`],
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    wsHeartbeatIntervalMs: parsed.WS_HEARTBEAT_INTERVAL_MS,
    version: parsed.npm_package_version,
    logLevel: parsed.LOG_LEVEL,
    serviceName: parsed.OTEL_SERVICE_NAME,
    otlpEndpoint: parsed.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelDisabled: parsed.OTEL_SDK_DISABLED,
    testMode: parsed.NODE_ENV === 'test',
    queuePrefix: queuePrefixFromEnv(parsed.QUEUE_PREFIX),
  };
}
