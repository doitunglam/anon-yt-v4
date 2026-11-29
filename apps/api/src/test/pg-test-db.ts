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

/** Creates a fresh, migrated Postgres database for one test file. Fails loudly without Postgres. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error(
      'DATABASE_URL is required for Postgres tests (see .env.example; pnpm infra:up)',
    );
  }
  const name = `aio_test_${process.pid}_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString() });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });

  const gate = new WriteGate();
  const gatedPool = new pg.Pool({
    connectionString: url.toString(),
    Client: gatedClientClass(gate),
  });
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
      await gatedPool.end();
      await pool.end();
      const cleanup = new pg.Client({ connectionString: baseUrl });
      await cleanup.connect();
      await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await cleanup.end();
    },
  };
}
