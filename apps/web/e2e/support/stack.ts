import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repository root: `apps/web/e2e/support` → four levels up. */
export const repoRoot = path.resolve(here, '../../../..');

let rootEnv: Record<string, string> | null = null;

/**
 * Reads the repository `.env` (the same file the API, worker, and migration script load) without
 * writing anything into `process.env`. Only `DATABASE_URL` is taken from it: every port and
 * connection a run uses is the isolation slot's, never the developer's own stack.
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

function readPort(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const port = Number.parseInt(value, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return port;
}

/** Returns `databaseUrl` with the database name replaced. */
function withDatabase(databaseUrl: string, databaseName: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

let cached: E2eSlot | null = null;

/**
 * Resolves the isolation-slot settings for a web e2e run (slot B by default: ports 4301/4302,
 * Redis db 9, `zz_b_…` throwaway databases). Every value can be moved by its `E2E_*` variable, so
 * a run follows whichever slot its coordinator assigned:
 *
 * | Variable          | Default                   |
 * | ----------------- | ------------------------- |
 * | `E2E_API_PORT`    | `4301`                    |
 * | `E2E_WEB_PORT`    | `4302`                    |
 * | `E2E_REDIS_URL`   | `redis://127.0.0.1:16379/9` |
 * | `E2E_DB_PREFIX`   | `zz_b_`                   |
 *
 * Ports and connections are never taken from `API_PORT` / `WEB_PORT` / `REDIS_URL` in `.env`:
 * those belong to the developer's own `pnpm dev` stack, and reusing them would let the run collide
 * with it. `DATABASE_URL` is only used to reach the Postgres server, then swapped for the run's own
 * throwaway database.
 */
export function e2eSlot(): E2eSlot {
  if (cached) {
    return cached;
  }

  const apiPort = readPort(process.env.E2E_API_PORT, 4301, 'E2E_API_PORT');
  const webPort = readPort(process.env.E2E_WEB_PORT, 4302, 'E2E_WEB_PORT');
  const redisUrl = process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:16379/9';
  // The prefix always ends with `_`, so a prefix can never be a prefix of another slot's names.
  const rawPrefix = process.env.E2E_DB_PREFIX?.trim() || 'zz_b_';
  const databasePrefix = rawPrefix.endsWith('_') ? rawPrefix : `${rawPrefix}_`;
  if (!/^zz_[a-z0-9]+_$/.test(databasePrefix)) {
    throw new Error(
      `Invalid E2E_DB_PREFIX "${rawPrefix}": a slot prefix looks like "zz_a_" (lowercase letters and digits)`,
    );
  }

  const baseDatabaseUrl = process.env.DATABASE_URL ?? readRootEnv().DATABASE_URL;
  if (!baseDatabaseUrl) {
    throw new Error(
      'DATABASE_URL is required for web e2e runs: copy .env.example to .env and run pnpm infra:up (see README)',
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
