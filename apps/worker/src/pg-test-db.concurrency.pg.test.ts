import { resolve } from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createWorkerTestDatabase,
  type WorkerTestDatabase,
} from './testing/pg-test-db.js';

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });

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
});
