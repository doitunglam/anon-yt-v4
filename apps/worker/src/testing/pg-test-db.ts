import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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

const readyTemplates = new Set<string>();
const WORKER_DB_PREFIX = process.env.E2E_DB_PREFIX ?? process.env.TEST_DB_PREFIX ?? 'aio_wtest_';
const THROWAWAY_NAME = /^[a-z][a-z0-9_]*$/;

function assertThrowawayName(name: string): void {
  if (!name.startsWith(WORKER_DB_PREFIX) || !THROWAWAY_NAME.test(name)) {
    throw new Error(
      `Refusing to manage database "${name}": worker tests may only create and drop ${WORKER_DB_PREFIX}* throwaway databases`,
    );
  }
}

function migrationsFingerprint(dir: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(resolve(dir, 'meta/_journal.json')));
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of files) {
    hash.update(file);
    hash.update(readFileSync(resolve(dir, file)));
  }
  return hash.digest('hex').slice(0, 8);
}

function advisoryLockKey(name: string): [number, number] {
  const digest = createHash('sha256').update(`pg-test-db:${name}`).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

function databaseUrlFor(baseUrl: string, name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function connectClient(connectionString: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  return client;
}

async function waitUntilNoSessions(admin: pg.Client, name: string): Promise<void> {
  for (;;) {
    const open = await admin.query(
      'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1',
      [name],
    );
    if ((open.rows[0] as { n: number }).n === 0) return;
    await new Promise((r) => setImmediate(r));
  }
}

/**
 * Ensures one migrated template database exists for this slot's prefix and migration set, built
 * once under an advisory lock (other processes wait, then reuse it).
 *
 * Why: `DROP DATABASE` always forces an immediate cluster-wide checkpoint. A database created with
 * the default `WAL_LOG` strategy and then migrated leaves every page of it dirty in shared_buffers
 * and every file queued for fsync, so with ~20 throwaway databases open (one suite, or several
 * suites and slots at once) each drop waited ~8 s for the checkpointer to write ~12k buffers and
 * fsync ~7k files. `STRATEGY = FILE_COPY` from a ready template copies files outside shared_buffers
 * and syncs them in the creating backend, so the checkpoints a drop forces stay short.
 */
async function ensureTemplateDatabase(
  admin: pg.Client,
  baseUrl: string,
  templateName: string,
): Promise<void> {
  assertThrowawayName(templateName);
  const cacheKey = `${baseUrl}\0${templateName}`;
  if (readyTemplates.has(cacheKey)) return;

  const [lockHi, lockLo] = advisoryLockKey(templateName);
  await admin.query('SELECT pg_advisory_lock($1, $2)', [lockHi, lockLo]);
  try {
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      templateName,
    ]);
    if ((existing.rowCount ?? 0) > 0) {
      readyTemplates.add(cacheKey);
      return;
    }

    const staging = `${templateName}_b_${process.pid}_${randomBytes(3).toString('hex')}`;
    assertThrowawayName(staging);
    await admin.query(`CREATE DATABASE "${staging}"`);
    try {
      const stagingPool = new pg.Pool({
        connectionString: databaseUrlFor(baseUrl, staging),
        max: 1,
      });
      try {
        await applyMigrations(stagingPool);
      } finally {
        await stagingPool.end();
      }
      // A closed client's backend exits a moment after the socket closes; RENAME and every
      // CREATE DATABASE … TEMPLATE need the database free of sessions, so wait for that state.
      await waitUntilNoSessions(admin, staging);
      await admin.query(`ALTER DATABASE "${staging}" RENAME TO "${templateName}"`);
      readyTemplates.add(cacheKey);
    } catch (error) {
      await dropDatabase(baseUrl, staging).catch(() => undefined);
      throw error;
    }
  } finally {
    await admin.query('SELECT pg_advisory_unlock($1, $2)', [lockHi, lockLo]).catch(() => undefined);
  }
}

async function createDatabaseFromTemplate(baseUrl: string, name: string): Promise<void> {
  const templateName = `${WORKER_DB_PREFIX}tmpl_w_${migrationsFingerprint(MIGRATIONS)}`;
  const admin = await connectClient(baseUrl);
  try {
    await ensureTemplateDatabase(admin, baseUrl, templateName);
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${templateName}" STRATEGY = FILE_COPY`);
  } finally {
    await admin.end();
  }
}

/** Drops one throwaway database, disconnecting whatever still holds it. */
async function dropDatabase(
  baseUrl: string,
  name: string,
  teardown?: TeardownState,
): Promise<void> {
  assertThrowawayName(name);
  if (teardown) teardown.tearingDown = true;
  const cleanup = await connectClient(baseUrl);
  try {
    await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await cleanup.end();
  }
}

/** Numbers this process's retired databases: `<prefix>trash_<pid>_<n>`. */
let retiredCount = 0;

/**
 * Retires one throwaway database instead of dropping it: disconnects whatever still holds it, then
 * renames it to `<prefix>trash_<pid>_<n>`. A rename needs no checkpoint, while `DROP DATABASE`
 * always forces an immediate cluster-wide one, so every teardown waited for every unsynced file in
 * the cluster (all suites, all slots). `dropRetiredTestDatabases()` drops the retired databases
 * together at the end of the run, where their drops share checkpoints.
 */
async function retireDatabase(baseUrl: string, name: string): Promise<void> {
  assertThrowawayName(name);
  retiredCount += 1;
  const trash = `${WORKER_DB_PREFIX}trash_${process.pid}_${retiredCount}`;
  assertThrowawayName(trash);
  const admin = await connectClient(baseUrl);
  try {
    // Only this database's own sessions, such as a connection a test opened and never closed.
    await admin.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [name],
    );
    await waitUntilNoSessions(admin, name);
    await admin.query(`ALTER DATABASE "${name}" RENAME TO "${trash}"`);
  } finally {
    await admin.end();
  }
}

const RETIRED_DROP_CONCURRENCY = 8;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The databases this helper names after a process: retired ones, and live ones a killed run left. */
const OWNED_BY_PROCESS = [
  new RegExp(`^${escapeRegExp(WORKER_DB_PREFIX)}trash_(\\d+)_\\d+$`),
  new RegExp(`^${escapeRegExp(WORKER_DB_PREFIX)}w_(\\d+)_[0-9a-f]{8}$`),
];

/**
 * True while the process can still use its databases. A test process Vitest has just stopped is a
 * zombie until it is reaped (still signalable, state `Z` in /proc): it holds no connection, so it
 * counts as exited.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as { code?: unknown }).code === 'EPERM';
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  } catch {
    return true;
  }
}

/**
 * Drops this slot's databases whose process has exited: the retired batch at the end of a run (the
 * Vitest global teardown, after the test processes are gone) and whatever a killed run left (the
 * global setup of the next one). Only names of this helper under this slot's prefix, never another
 * slot's; a database of a process still running (a parallel run of the same slot) is left to that
 * run. Up to {@link RETIRED_DROP_CONCURRENCY} drops run at once, so they share the checkpoints
 * `DROP DATABASE` forces. Returns the names it dropped.
 */
export async function dropRetiredTestDatabases(): Promise<string[]> {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) return [];
  const admin = await connectClient(baseUrl);
  let names: string[];
  try {
    const rows = await admin.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE starts_with(datname, $1)',
      [WORKER_DB_PREFIX],
    );
    names = rows.rows
      .map((row) => row.datname)
      .filter((name) => {
        const pid = OWNED_BY_PROCESS.map((pattern) => pattern.exec(name)?.[1]).find(Boolean);
        return pid !== undefined && !isRunning(Number(pid));
      });
  } finally {
    await admin.end();
  }
  const queue = [...names];
  await Promise.all(
    Array.from({ length: Math.min(RETIRED_DROP_CONCURRENCY, queue.length) }, async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        await dropDatabase(baseUrl, name);
      }
    }),
  );
  return names;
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
  const name = `${WORKER_DB_PREFIX}w_${process.pid}_${randomBytes(4).toString('hex')}`;
  assertThrowawayName(name);
  await createDatabaseFromTemplate(baseUrl, name);

  const connectionString = databaseUrlFor(baseUrl, name);
  const teardown: TeardownState = { tearingDown: false };
  const gate = new WriteGate();
  // Explicit small pools (pg's default is 10 each): every suite opens one of these per database,
  // so several suites in several slots at once stay far below the server's max_connections.
  const pool = new pg.Pool({ connectionString, max: 3 });
  tolerateDropTermination(pool, teardown);
  const gatedPool = new pg.Pool({
    connectionString,
    max: 2,
    Client: gatedClientClass(gate),
  });
  tolerateDropTermination(gatedPool, teardown);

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
      // Every pool this helper created ends before the database is retired, so the retirement never
      // has to terminate a connection of its own. Marking the teardown first covers the one window
      // that remains: the socket of a client as it is closing, which the server may still terminate.
      teardown.tearingDown = true;
      await Promise.all([gatedPool.end(), pool.end()]);
      await retireDatabase(baseUrl, name);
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
