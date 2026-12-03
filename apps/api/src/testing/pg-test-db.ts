import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { AppDatabase } from '../infrastructure/db/client.js';
import * as schema from '../infrastructure/db/schema.js';

dotenv.config({ path: resolve(import.meta.dirname, '../../../../.env'), quiet: true });

const WRITE_SQL = /^\s*(insert|update|delete)\b/i;
/** A locking read (`SELECT … FOR UPDATE` / `FOR SHARE`) is held like a write (design.md → Definitions). */
const LOCKING_SELECT = /^\s*select\b[\s\S]*\bfor\s+(no\s+key\s+update|update|key\s+share|share)\b/i;

/**
 * Holds one connection pool's next write or locking statement (INSERT/UPDATE/DELETE, or
 * SELECT … FOR UPDATE/SHARE) until released.
 * This is the "controlled interleaving" of docs/spec-standard.md: the test decides the order,
 * not timing.
 */
export class WriteGate {
  private armed: { reached: () => void; release: Promise<void> } | null = null;

  /** Arms the gate for the next write statement sent through this pool. */
  arm(): { reached: Promise<void>; release: () => void } {
    let reached!: () => void;
    let release!: () => void;
    const reachedPromise = new Promise<void>((r) => (reached = r));
    const releasePromise = new Promise<void>((r) => (release = r));
    this.armed = { reached, release: releasePromise };
    return { reached: reachedPromise, release };
  }

  /** Disarms a gate that was never reached (write A finished without writing). */
  disarm(): void {
    this.armed = null;
  }

  /** Called before a statement is sent; resolves when the statement may run. */
  async before(sql: string): Promise<void> {
    if (!this.armed || !(WRITE_SQL.test(sql) || LOCKING_SELECT.test(sql))) return;
    const armed = this.armed;
    this.armed = null;
    armed.reached();
    await armed.release;
  }
}

function sqlText(config: unknown): string {
  if (typeof config === 'string') return config;
  if (config && typeof config === 'object' && 'text' in config) {
    return String((config as { text: unknown }).text);
  }
  return '';
}

function gatedClientClass(gate: WriteGate): typeof pg.Client {
  class GatedClient extends pg.Client {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    override query(...args: any[]): any {
      const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
      const run = gate.before(sqlText(args[0])).then(() =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (pg.Client.prototype.query as any).apply(this, args),
      );
      if (callback) {
        run.then(
          (result: unknown) => callback(null, result),
          (error: unknown) => callback(error),
        );
        return undefined;
      }
      return run;
    }
  }
  return GatedClient as unknown as typeof pg.Client;
}

export interface TestDatabase {
  /** Ungated database (write B, setup, assertions). */
  db: AppDatabase;
  /** Database whose pool's next write can be held with `gate.arm()` (write A). */
  gatedDb: AppDatabase;
  gate: WriteGate;
  /** Raw pool for assertions on rows. */
  pool: pg.Pool;
  /**
   * Resolves once `promise` has settled or a backend of this database is waiting on a lock.
   * Never resolves on timing alone.
   */
  settledOrBlocked(promise: Promise<unknown>): Promise<void>;
  close(): Promise<void>;
}

/**
 * Prefix of every throwaway database. The isolation slot names it (for example `zz_c_`) so a run
 * only ever creates and drops the databases of its own slot; the default is `zz_e2e_`.
 */
export const TEST_DATABASE_PREFIX =
  process.env.E2E_DB_PREFIX ?? process.env.TEST_DB_PREFIX ?? 'zz_e2e_';

const THROWAWAY_NAME = /^[a-z][a-z0-9_]*$/;

/** Guards every create/drop: a test database is always one of this prefix. */
function assertThrowawayName(name: string): void {
  if (!name.startsWith(TEST_DATABASE_PREFIX) || !THROWAWAY_NAME.test(name)) {
    throw new Error(
      `Refusing to manage database "${name}": tests may only create and drop ${TEST_DATABASE_PREFIX}* throwaway databases`,
    );
  }
}

/**
 * SQLSTATE PostgreSQL sends a backend it shuts down itself: `FATAL: terminating connection due to
 * administrator command`. `DROP DATABASE … WITH (FORCE)` sends it to every remaining connection.
 */
const ADMINISTRATOR_TERMINATION = '57P01';

/**
 * True only for the server closing a connection while the throwaway database is being torn down:
 * that termination is expected noise, and ignoring it at any other time would hide a real lost
 * connection. The pool reports it through its `error` event because the client was idle.
 */
export function isTeardownTermination(error: unknown, tearingDown: boolean): boolean {
  return (
    tearingDown && (error as { code?: unknown } | null | undefined)?.code === ADMINISTRATOR_TERMINATION
  );
}

/** How far a test database's teardown has progressed; only a teardown may silence a 57P01. */
interface TeardownState {
  tearingDown: boolean;
}

/**
 * Gives a pool an `error` listener, which an idle client needs: without one, Node throws the
 * server's error out of the event loop and fails a run whose tests all passed (CI run
 * 46503225643). Only the 57P01 of a database being torn down is ignored; every other error, and the
 * same 57P01 before teardown started, is rethrown so nothing is swallowed.
 */
function tolerateDropTermination(pool: pg.Pool, teardown: TeardownState): void {
  pool.on('error', (error) => {
    if (isTeardownTermination(error, teardown.tearingDown)) return;
    throw error;
  });
}

/** Drops one throwaway database, disconnecting whatever still holds it. */
async function dropDatabase(
  baseUrl: string,
  name: string,
  teardown?: TeardownState,
): Promise<void> {
  assertThrowawayName(name);
  if (teardown) teardown.tearingDown = true;
  const cleanup = new pg.Client({ connectionString: baseUrl });
  await cleanup.connect();
  try {
    await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await cleanup.end();
  }
}

/** Creates a fresh, migrated Postgres database for one test file. Fails loudly without Postgres. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error(
      'DATABASE_URL is required for Postgres tests (see .env.example; pnpm infra:up)',
    );
  }
  const name = `${TEST_DATABASE_PREFIX}${process.pid}_${randomBytes(4).toString('hex')}`;
  assertThrowawayName(name);
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  try {
    return await openTestDatabase(baseUrl, name);
  } catch (error) {
    // A failure while migrating or wiring the pools must not leak the database it created.
    await dropDatabase(baseUrl, name).catch(() => undefined);
    throw error;
  }
}

async function openTestDatabase(baseUrl: string, name: string): Promise<TestDatabase> {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const teardown: TeardownState = { tearingDown: false };
  const gate = new WriteGate();

  const pool = new pg.Pool({ connectionString: url.toString() });
  tolerateDropTermination(pool, teardown);
  const gatedPool = new pg.Pool({
    connectionString: url.toString(),
    Client: gatedClientClass(gate),
  });
  tolerateDropTermination(gatedPool, teardown);

  const db = drizzle(pool, { schema });
  const gatedDb = drizzle(gatedPool, { schema });
  try {
    await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });
  } catch (error) {
    // A pool opened before the migration failed must not outlive it, or the database this helper
    // created would be dropped while its idle connections were still open.
    teardown.tearingDown = true;
    await gatedPool.end();
    await pool.end();
    throw error;
  }

  async function settledOrBlocked(promise: Promise<unknown>): Promise<void> {
    let settled = false;
    promise.then(
      () => (settled = true),
      () => (settled = true),
    );
    for (;;) {
      await new Promise((r) => setImmediate(r));
      if (settled) return;
      const waiting = await pool.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if ((waiting.rows[0] as { n: number }).n > 0) return;
    }
  }

  return {
    db,
    gatedDb,
    gate,
    pool,
    settledOrBlocked,
    async close() {
      // Every pool this helper created ends before the database is dropped, so the drop never has to
      // force a connection open. Marking the teardown first covers the one window that remains: the
      // socket of a client as it is closing, which the server may still terminate.
      teardown.tearingDown = true;
      await gatedPool.end();
      await pool.end();
      await dropDatabase(baseUrl, name, teardown);
    },
  };
}
