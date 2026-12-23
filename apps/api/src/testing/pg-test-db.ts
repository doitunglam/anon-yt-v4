import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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

const MIGRATIONS_DIR = resolve(import.meta.dirname, '../../drizzle');
const readyTemplates = new Set<string>();

function migrationsFingerprint(dir: string): string {
  const hash = createHash('sha256');
  const journalPath = resolve(dir, 'meta/_journal.json');
  hash.update(readFileSync(journalPath));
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
        await migrate(drizzle(stagingPool, { schema }), { migrationsFolder: MIGRATIONS_DIR });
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
  const templateName = `${TEST_DATABASE_PREFIX}tmpl_api_${migrationsFingerprint(MIGRATIONS_DIR)}`;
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
  const trash = `${TEST_DATABASE_PREFIX}trash_${process.pid}_${retiredCount}`;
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
  new RegExp(`^${escapeRegExp(TEST_DATABASE_PREFIX)}trash_(\\d+)_\\d+$`),
  new RegExp(`^${escapeRegExp(TEST_DATABASE_PREFIX)}(\\d+)_[0-9a-f]{8}$`),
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
      [TEST_DATABASE_PREFIX],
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
  await createDatabaseFromTemplate(baseUrl, name);

  try {
    return await openTestDatabase(baseUrl, name);
  } catch (error) {
    // A failure while wiring the pools must not leak the database it created.
    await dropDatabase(baseUrl, name).catch(() => undefined);
    throw error;
  }
}

async function openTestDatabase(baseUrl: string, name: string): Promise<TestDatabase> {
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

  const db = drizzle(pool, { schema });
  const gatedDb = drizzle(gatedPool, { schema });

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
