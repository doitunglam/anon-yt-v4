import { resolve } from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });

/**
 * Relations a checkpoint still has to fsync: freshly created files are only synced by the next
 * checkpoint, and every `DROP DATABASE` forces one, cluster-wide. Calibrated on the local
 * Postgres 17: 300 such relations made one CHECKPOINT take ~1 s, 1500 took ~15 s.
 */
const UNSYNCED_RELATIONS = 400;
/** The bound one teardown must meet while those relations wait for a checkpoint. */
const TEARDOWN_BOUND_MS = 750;

function createUnsyncedRelations(count: number): string {
  return `DO $$ BEGIN FOR i IN 1..${count} LOOP
    EXECUTE format('CREATE TABLE unsynced_%s (id int PRIMARY KEY)', i);
  END LOOP; END $$`;
}

/** Dropping them forgets their pending fsyncs, so the test leaves no checkpoint debt behind. */
function dropUnsyncedRelations(count: number): string {
  return `DO $$ BEGIN FOR i IN 1..${count} LOOP
    EXECUTE format('DROP TABLE IF EXISTS unsynced_%s', i);
  END LOOP; END $$`;
}

describe('worker throwaway database concurrent create and drop', () => {
  const siblings: WorkerTestDatabase[] = [];

  beforeAll(async () => {
    const created = await Promise.all(
      Array.from({ length: 20 }, async (_, index) => {
        const db = await createWorkerTestDatabase();
        await db.pool.query(
          `INSERT INTO channels (id, name, niche, description, language)
           VALUES ($1, $2, 'finance', '', 'English')`,
          [`ch_wsib_${index}`, `Worker Sibling ${index}`],
        );
        return db;
      }),
    );
    siblings.push(...created);
  });

  afterAll(async () => {
    await Promise.all(siblings.splice(0).map((db) => db.close()));
  });

  it('creates, queries, and drops a database within 5s while 20 sibling suites are active', async () => {
    const baseUrl = process.env.DATABASE_URL;
    if (!baseUrl) throw new Error('DATABASE_URL is required for Postgres tests');

    const target = await createWorkerTestDatabase();
    const name = new URL(target.pool.options.connectionString ?? '').pathname.slice(1);
    const res = await target.pool.query('SELECT count(*)::int AS n FROM channels');
    expect((res.rows[0] as { n: number }).n).toBe(0);

    await target.close();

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

  it('runs 8 concurrent create/query/close cycles cleanly without dropping sibling databases', async () => {
    const cycles = await Promise.all(
      Array.from({ length: 8 }, async (_, index) => {
        const db = await createWorkerTestDatabase();
        const name = new URL(db.pool.options.connectionString ?? '').pathname.slice(1);
        await db.pool.query(
          `INSERT INTO channels (id, name, niche, description, language)
           VALUES ($1, $2, 'finance', '', 'English')`,
          [`ch_wcyc_${index}`, `Worker Cycle ${index}`],
        );
        const count = await db.pool.query('SELECT count(*)::int AS n FROM channels');
        await db.close();
        return { name, count: (count.rows[0] as { n: number }).n };
      }),
    );

    expect(cycles.every((c) => c.count === 1)).toBe(true);
    const siblingCheck = await siblings[0]!.pool.query('SELECT count(*)::int AS n FROM channels');
    expect((siblingCheck.rows[0] as { n: number }).n).toBe(1);
  });

  describe('teardown while relations wait for a checkpoint', () => {
    // Created before the test, so the test's own time is teardown only (creation needs checkpoints).
    const teardownTargets: WorkerTestDatabase[] = [];

    beforeAll(async () => {
      teardownTargets.push(
        ...(await Promise.all(Array.from({ length: 8 }, () => createWorkerTestDatabase()))),
      );
    });

    afterAll(async () => {
      await Promise.all(teardownTargets.splice(0).map((db) => db.close()));
    });

    it(`tears down 8 databases in parallel, each within ${TEARDOWN_BOUND_MS} ms, while ${UNSYNCED_RELATIONS} relations wait for a checkpoint`, async () => {
      const targets = teardownTargets.splice(0);
      expect(targets).toHaveLength(8);
      const dirt = siblings[1]!;
      await dirt.pool.query(createUnsyncedRelations(UNSYNCED_RELATIONS));
      try {
        const took = await Promise.all(
          targets.map(async (target) => {
            const started = performance.now();
            await target.close();
            return Math.round(performance.now() - started);
          }),
        );
        expect(took.filter((ms) => ms >= TEARDOWN_BOUND_MS)).toEqual([]);
      } finally {
        await dirt.pool.query(dropUnsyncedRelations(UNSYNCED_RELATIONS));
      }
    });
  });
});
