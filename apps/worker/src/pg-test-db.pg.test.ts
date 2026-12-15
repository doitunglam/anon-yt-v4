import { resolve } from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import {
  createWorkerTestDatabase,
  isTeardownTermination,
  type WorkerTestDatabase,
} from './testing/pg-test-db.js';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });

// The throwaway-database harness is a test support module (`apps/worker/src/test/pg-test-db.ts`), and
// docs/testing-guide.md §3 keeps test files out of support folders, so its Postgres tests live here
// next to the helper they serve.
//
// The API's harness hit this defect in CI (run 46503225643, the `verify` job) and the worker's
// harness carries the same teardown: it drops a throwaway database while a pool may still hold
// connections, so PostgreSQL's own termination of them (`FATAL: terminating connection due to
// administrator command`, SQLSTATE 57P01) escapes as an uncaught exception and fails a run whose
// tests all passed. An idle client reports such an error through its pool's `error` event, and a
// pool without a listener for it throws the error out of the event loop (node-postgres →
// `pool.on('error')`).

/** What PostgreSQL sends a backend it terminates itself, exactly as CI saw it. */
function termination(): Error {
  return Object.assign(new Error('terminating connection due to administrator command'), {
    code: '57P01',
  });
}

/** One client the way pg-pool holds it when idle: pooled, connected, and reported to the pool. */
async function idleClient(t: WorkerTestDatabase): Promise<pg.PoolClient> {
  const client = await t.pool.connect();
  client.release();
  return client;
}

describe('worker throwaway database teardown', () => {
  it('ignores the server terminating an idle client while the database is being torn down', async () => {
    const t = await createWorkerTestDatabase();
    const client = await idleClient(t);

    // pg-pool puts its own idle listener back on a released client, so the client's error reaches
    // the pool — the path CI took — and the harness's teardown is already in progress.
    const closing = t.close();
    expect(() => client.emit('error', termination())).not.toThrow();
    await closing;
  });

  it('still throws any other error an idle client reports during teardown', async () => {
    const t = await createWorkerTestDatabase();
    const client = await idleClient(t);

    const closing = t.close();
    expect(() => client.emit('error', new Error('the pool is broken'))).toThrow(
      'the pool is broken',
    );
    await closing;
  });

  it('still throws the server terminating an idle client when no teardown is in progress', async () => {
    const t = await createWorkerTestDatabase();
    const client = await idleClient(t);

    expect(() => client.emit('error', termination())).toThrow(
      'terminating connection due to administrator command',
    );
    await t.close();
  });

  it('only treats a 57P01 as ignorable, and only while tearing down', () => {
    expect(isTeardownTermination(termination(), true)).toBe(true);
    expect(isTeardownTermination(termination(), false)).toBe(false);
    expect(
      isTeardownTermination(Object.assign(new Error('deadlock'), { code: '40P01' }), true),
    ).toBe(false);
    expect(isTeardownTermination(new Error('terminating connection'), true)).toBe(false);
    expect(isTeardownTermination(null, true)).toBe(false);
  });

  it('leaves no backend of the database it dropped', async () => {
    const baseUrl = process.env.DATABASE_URL;
    if (!baseUrl) throw new Error('DATABASE_URL is required for Postgres tests');
    const t = await createWorkerTestDatabase();
    const name = new URL(t.pool.options.connectionString ?? '').pathname.slice(1);
    await Promise.all([t.pool.query('SELECT 1'), t.gatedPool.query('SELECT 1')]);

    // Every pool ends before the drop, so the drop never has a connection left to force shut.
    await t.close();

    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    try {
      const left = await admin.query(
        'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1',
        [name],
      );
      expect((left.rows[0] as { n: number }).n).toBe(0);
      const dropped = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
      expect(dropped.rowCount).toBe(0);
    } finally {
      await admin.end();
    }
  });
});
