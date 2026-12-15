import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: resolve(import.meta.dirname, '../../../../.env'), quiet: true });

const MIGRATIONS = resolve(import.meta.dirname, '../../../api/drizzle');
const WRITE_SQL = /^\s*(insert|update|delete)\b/i;
/** A locking read (`SELECT … FOR UPDATE` / `FOR SHARE`) is held like a write (design.md → Definitions). */
const LOCKING_SELECT = /^\s*select\b[\s\S]*\bfor\s+(no\s+key\s+update|update|key\s+share|share)\b/i;

/**
 * Holds the worker pool's next write or locking statement until released — the "controlled
 * interleaving" of docs/spec-standard.md §3. Same contract as apps/api/src/test/pg-test-db.ts;
 * `when` lets a test hold a write at a chosen step (the first write or locking statement for which
 * `when(sql)` is true; it receives the statement text).
 */
export class WriteGate {
  private armed: {
    when: (sql: string) => boolean;
    reached: () => void;
    release: Promise<void>;
  } | null = null;

  arm(when: (sql: string) => boolean = () => true): {
    reached: Promise<void>;
    release: () => void;
  } {
    let reached!: () => void;
    let release!: () => void;
    const reachedPromise = new Promise<void>((r) => (reached = r));
    const releasePromise = new Promise<void>((r) => (release = r));
    this.armed = { when, reached, release: releasePromise };
    return { reached: reachedPromise, release };
  }

  disarm(): void {
    this.armed = null;
    this.failing = null;
  }

  private failing: { when: (sql: string) => boolean; message: string; failed: () => void } | null =
    null;

  /**
   * Makes the next write or locking statement for which `when(sql)` is true fail with
   * `new Error(message)` instead of being sent (a dropped connection on exactly that statement).
   * Fires once. `failed` resolves when it fired.
   */
  failNext(when: (sql: string) => boolean, message: string): { failed: Promise<void> } {
    let failed!: () => void;
    const promise = new Promise<void>((r) => (failed = r));
    this.failing = { when, message, failed };
    return { failed: promise };
  }

  async before(sql: string): Promise<void> {
    if (
      this.failing &&
      (WRITE_SQL.test(sql) || LOCKING_SELECT.test(sql)) &&
      this.failing.when(sql)
    ) {
      const failing = this.failing;
      this.failing = null;
      failing.failed();
      throw new Error(failing.message);
    }
    if (!this.armed || !(WRITE_SQL.test(sql) || LOCKING_SELECT.test(sql))) return;
    if (!this.armed.when(sql)) return;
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

export interface WorkerTestDatabase {
  /** Ungated pool: the owner's committed effects, setup and assertions. */
  pool: pg.Pool;
  /** Pool the worker under test uses; its next write can be held with `gate.arm()`. */
  gatedPool: pg.Pool;
  gate: WriteGate;
  redisUrl: string;
  settledOrBlocked(promise: Promise<unknown>): Promise<void>;
  close(): Promise<void>;
}

async function applyMigrations(pool: pg.Pool): Promise<void> {
  const journal = JSON.parse(readFileSync(resolve(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as {
    entries: Array<{ idx: number; tag: string }>;
  };
  for (const entry of [...journal.entries].sort((a, b) => a.idx - b.idx)) {
    const sql = readFileSync(resolve(MIGRATIONS, `${entry.tag}.sql`), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) {
      if (statement.trim()) await pool.query(statement);
    }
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
    tearingDown &&
    (error as { code?: unknown } | null | undefined)?.code === ADMINISTRATOR_TERMINATION
  );
}

/** How far a test database's teardown has progressed; only a teardown may silence a 57P01. */
interface TeardownState {
  tearingDown: boolean;
}

/**
 * Gives a pool an `error` listener, which an idle client needs: without one, Node throws the
 * server's error out of the event loop and fails a run whose tests all passed (CI run 46503225643,
 * where the API's harness leaked the same 57P01). Only the 57P01 of a database being torn down is
 * ignored; every other error, and the same 57P01 before teardown started, is rethrown so nothing
 * is swallowed.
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
  if (teardown) teardown.tearingDown = true;
  const cleanup = new pg.Client({ connectionString: baseUrl });
  await cleanup.connect();
  try {
    await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await cleanup.end();
  }
}

/** A fresh Postgres database with the API's migrations applied. Fails loudly without Postgres. */
export async function createWorkerTestDatabase(): Promise<WorkerTestDatabase> {
  const baseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!baseUrl || !redisUrl) {
    throw new Error(
      'DATABASE_URL and REDIS_URL are required for worker Postgres tests (pnpm infra:up)',
    );
  }
  const name = `aio_wtest_${process.pid}_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();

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
  try {
    await applyMigrations(pool);
  } catch (error) {
    // A pool opened before the migration failed must not outlive it, or the database this helper
    // created would be dropped while its idle connections were still open.
    teardown.tearingDown = true;
    await gatedPool.end();
    await pool.end();
    await dropDatabase(baseUrl, name, teardown);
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
    pool,
    gatedPool,
    gate,
    redisUrl,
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
 * Controlled interleaving: A (the worker job, on the gated pool) runs until its first write or
 * locking statement sent once `when()` is true, and is held there; B (the owner's committed
 * effect) commits; then A goes on. Fails the test when A settles without being held.
 */
export async function interleave<A, B>(
  t: WorkerTestDatabase,
  a: () => Promise<A>,
  b: () => Promise<B>,
  when?: (sql: string) => boolean,
): Promise<{ a: Outcome<A>; b: Outcome<B> }> {
  const { reached, release } = t.gate.arm(when);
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
  release();
  const resultA = await aResult;
  t.gate.disarm();
  return { a: resultA, b: await bResult };
}
