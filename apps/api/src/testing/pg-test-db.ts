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
    this.failing = null;
  }

  private failing: {
    when: (sql: string, params: unknown[]) => boolean;
    message: string;
    fired: boolean;
  } | null = null;

  /**
   * Makes the next write or locking statement for which `when(sql, params)` is true fail with
   * `new Error(message)` instead of being sent (a dropped connection on exactly that statement).
   * Fires once; `fired()` tells whether it did.
   */
  failNext(
    when: (sql: string, params: unknown[]) => boolean,
    message: string,
  ): { fired: () => boolean } {
    const failing = { when, message, fired: false };
    this.failing = failing;
    return { fired: () => failing.fired };
  }

  /** Called before a statement is sent; resolves when the statement may run. */
  async before(sql: string, params: unknown[] = []): Promise<void> {
    if (
      this.failing &&
      (WRITE_SQL.test(sql) || LOCKING_SELECT.test(sql)) &&
      this.failing.when(sql, params)
    ) {
      const failing = this.failing;
      this.failing = null;
      failing.fired = true;
      throw new Error(failing.message);
    }
    if (!this.armed || !(WRITE_SQL.test(sql) || LOCKING_SELECT.test(sql))) return;
    const armed = this.armed;
    this.armed = null;
    armed.reached();
    await armed.release;
  }
}

function sqlParams(args: unknown[]): unknown[] {
  if (Array.isArray(args[1])) return args[1] as unknown[];
  const config = args[0];
  if (config && typeof config === 'object' && 'values' in config) {
    const values = (config as { values: unknown }).values;
    return Array.isArray(values) ? values : [];
  }
  return [];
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
      const run = gate.before(sqlText(args[0]), sqlParams(args)).then(() =>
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

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

export function outcome<T>(promise: Promise<T>): Promise<Outcome<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

/**
 * Controlled interleaving (docs/spec-standard.md §3, design.md → Definitions → Held at its lock):
 * A runs on the gated pool until its first write or locking statement and is held there; B runs
 * and commits (or blocks on A's lock); `between` runs; then A goes on.
 *
 * Fails the test when A settles without reaching its gate: a race test whose A never wrote did
 * not race, and must not pass as if it had.
 */
export async function interleave<A, B>(
  t: TestDatabase,
  a: () => Promise<A>,
  b: () => Promise<B>,
  between?: () => Promise<void>,
): Promise<{ a: Outcome<A>; b: Outcome<B> }> {
  const { reached, release } = t.gate.arm();
  const aResult = outcome(a());
  const first = await Promise.race([
    reached.then(() => 'held' as const),
    aResult.then(() => 'settled' as const),
  ]);
  if (first !== 'held') {
    t.gate.disarm();
    const settled = await aResult;
    throw new Error(
      `interleave: A was not held at its gate; it ${
        settled.ok
          ? 'finished'
          : `failed (${String((settled.error as Error)?.message ?? settled.error)})`
      } before sending a write or locking statement`,
    );
  }
  const bPromise = b();
  const bResult = outcome(bPromise);
  await t.settledOrBlocked(bPromise);
  if (between) await between();
  release();
  const resultA = await aResult;
  t.gate.disarm();
  return { a: resultA, b: await bResult };
}
