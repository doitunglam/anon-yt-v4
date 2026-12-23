import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  E2E_SLOT_ENV,
  requireDatabasePrefix,
  requireIsolationEnv,
  requirePort,
  requireSlotRedisUrl,
} from '@aio/test-support';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repository root: `apps/web/e2e/support` → four levels up. */
export const repoRoot = path.resolve(here, '../../../..');

let rootEnv: Record<string, string> | null = null;

/**
 * Reads the repository `.env` (the same file the API, worker, and migration script load) without
 * writing anything into `process.env`. Only `DATABASE_URL` may come from it: the Postgres server a
 * run connects to, which it then swaps for its own throwaway database. Every slot value (ports,
 * Redis, database prefix) comes from the shell, never from `.env`, because `.env` holds the
 * developer's own `pnpm dev` stack.
 */
function readRootEnv(): Record<string, string> {
  if (rootEnv) {
    return rootEnv;
  }
  const values: Record<string, string> = {};
  const envPath = path.join(repoRoot, '.env');
  if (existsSync(envPath)) {
    for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      const eqIndex = line.indexOf('=');
      if (eqIndex <= 0) {
        continue;
      }
      values[line.slice(0, eqIndex).trim()] = line.slice(eqIndex + 1).trim();
    }
  }
  rootEnv = values;
  return values;
}

export interface E2eSlot {
  /** API (NestJS) port of the isolation slot. */
  apiPort: number;
  /** Web (Vite) port of the isolation slot. */
  webPort: number;
  /** Redis connection of the isolation slot (never db 0). */
  redisUrl: string;
  apiUrl: string;
  webUrl: string;
  /** Throwaway-database prefix of the isolation slot (`zz_a_`, `zz_b_`, …). */
  databasePrefix: string;
  /** Throwaway database this run creates and drops (`zz_a_…`). */
  databaseName: string;
  /** `DATABASE_URL` the API, worker, and migrations run against. */
  databaseUrl: string;
  /** Maintenance connection used to create and drop `databaseName` (never the `app` database). */
  adminUrl: string;
}

/** Returns `databaseUrl` with the database name replaced. */
function withDatabase(databaseUrl: string, databaseName: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

let cached: E2eSlot | null = null;

/**
 * Resolves the isolation-slot settings for a web e2e run. The slot comes from the shell, exactly as
 * the coordinator assigned it, and there is no default: a missing variable throws with the exports
 * to set, so a run can never quietly land on another worker's slot (or the owner's `pnpm dev` stack):
 *
 * | Variable          | Meaning                                       |
 * | ----------------- | --------------------------------------------- |
 * | `E2E_API_PORT`    | API (NestJS) port of the slot                 |
 * | `E2E_WEB_PORT`    | web (Vite) port of the slot                   |
 * | `E2E_REDIS_URL`   | slot Redis database (never db 0)              |
 * | `E2E_DB_PREFIX`   | throwaway-database prefix of the slot (`zz_a_`) |
 *
 * The URL forms are derived from those two ports, so `E2E_API_PORT=4201` means
 * `http://127.0.0.1:4201` and nothing else. `DATABASE_URL` (shell, falling back to `.env`) is only
 * used to reach the Postgres server, then swapped for the run's own throwaway database.
 */
export function e2eSlot(): E2eSlot {
  if (cached) {
    return cached;
  }

  const slotEnv = requireIsolationEnv(E2E_SLOT_ENV, 'web e2e');
  const apiPort = requirePort(slotEnv.E2E_API_PORT, 'E2E_API_PORT');
  const webPort = requirePort(slotEnv.E2E_WEB_PORT, 'E2E_WEB_PORT');
  const redisUrl = requireSlotRedisUrl(slotEnv.E2E_REDIS_URL, 'E2E_REDIS_URL');
  const databasePrefix = requireDatabasePrefix(slotEnv.E2E_DB_PREFIX);
  if (apiPort === webPort) {
    throw new Error(
      `E2E_API_PORT and E2E_WEB_PORT are both ${apiPort}: the API and the web app need their own port`,
    );
  }

  const baseDatabaseUrl = process.env.DATABASE_URL?.trim() || readRootEnv().DATABASE_URL;
  if (!baseDatabaseUrl) {
    throw new Error(
      'DATABASE_URL is required for web e2e runs: export it or copy .env.example to .env and run pnpm infra:up (see README)',
    );
  }

  // One name per run, shared by the config, `start-api.ts`, and the global teardown: the variable
  // lives on `process.env` so a re-evaluated config and Playwright's forked workers agree on it.
  process.env.E2E_DATABASE_NAME ??= `${databasePrefix}web_e2e_${process.pid}_${randomBytes(3).toString('hex')}`;
  const databaseName = process.env.E2E_DATABASE_NAME;

  cached = {
    apiPort,
    webPort,
    redisUrl,
    apiUrl: `http://127.0.0.1:${apiPort}`,
    webUrl: `http://127.0.0.1:${webPort}`,
    databasePrefix,
    databaseName,
    databaseUrl: withDatabase(baseDatabaseUrl, databaseName),
    adminUrl: withDatabase(baseDatabaseUrl, 'postgres'),
  };
  return cached;
}

/**
 * Environment for every server the run starts: slot ports, the throwaway database, and slot Redis.
 * The domain agent answers through the deterministic `FakeListChatModel`
 * (`packages/domain-agent/src/subgraphs`), so a run never calls a paid LLM provider. Telemetry is
 * disabled so e2e traffic never lands in ClickStack.
 */
export function stackEnv(slot: E2eSlot): Record<string, string> {
  return {
    DATABASE_URL: slot.databaseUrl,
    REDIS_URL: slot.redisUrl,
    API_PORT: String(slot.apiPort),
    WEB_PORT: String(slot.webPort),
    API_URL: slot.apiUrl,
    VITE_API_URL: slot.apiUrl,
    E2E_DATABASE_NAME: slot.databaseName,
    E2E_ADMIN_DATABASE_URL: slot.adminUrl,
    OTEL_SDK_DISABLED: 'true',
    // `info`: the worker's readiness line (`worker ready`) is logged at info, and the Playwright
    // web-server entry waits for it.
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
  };
}
