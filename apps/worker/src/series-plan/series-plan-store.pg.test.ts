import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from '../testing/pg-test-db.js';
import { SeriesPlanStore } from './series-plan-store.js';

let database: WorkerTestDatabase;

beforeAll(async () => {
  database = await createWorkerTestDatabase();
}, 60_000);

afterAll(async () => {
  await database?.close();
});

describe('Series plan materialization', () => {
  it('[REQ-series-020.S5] leaves all stored state unchanged when the active run is terminal', async () => {
    const channelId = randomUUID();
    const seriesId = randomUUID();
    const runId = randomUUID();
    const episodeId = randomUUID();
    await database.pool.query(
      `INSERT INTO channels (id, name, niche) VALUES ($1, 'Test', 'finance')`,
      [channelId],
    );
    await database.pool.query(
      `INSERT INTO runs (id, status, prompt) VALUES ($1, 'completed', $2)`,
      [runId, `series-plan:${seriesId}`],
    );
    await database.pool.query(
      `INSERT INTO series (id, channel_id, title, plan_status, active_run_id) VALUES ($1, $2, 'Test', 'drafting', $3)`,
      [seriesId, channelId, runId],
    );
    await database.pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status) VALUES ($1, $2, $3, 1, 'Original', 'Old question', 'Old pitch', 'planned')`,
      [episodeId, seriesId, channelId],
    );
    const beforeSeries = await database.pool.query(`SELECT * FROM series WHERE id = $1`, [
      seriesId,
    ]);
    const beforeEpisodes = await database.pool.query(
      `SELECT * FROM episodes WHERE series_id = $1`,
      [seriesId],
    );
    const beforeEvents = await database.pool.query(`SELECT * FROM run_events WHERE run_id = $1`, [
      runId,
    ]);

    const result = await new SeriesPlanStore(database.pool).approveAndMaterializeEpisodes({
      seriesId,
      channelId,
      runId,
      plan: {
        premise: 'Premise',
        promise: 'Promise',
        episodes: [
          {
            order: 1,
            title: 'Replacement',
            question: 'Question',
            pitch: 'Pitch',
            demand: '',
            surprise: '',
            cost: '',
          },
        ],
      },
      reviewRun: { passed: true, rounds: [] },
    });

    expect(result).toEqual({ wrote: false, event: null });
    expect(
      (await database.pool.query(`SELECT * FROM series WHERE id = $1`, [seriesId])).rows,
    ).toEqual(beforeSeries.rows);
    expect(
      (await database.pool.query(`SELECT * FROM episodes WHERE series_id = $1`, [seriesId])).rows,
    ).toEqual(beforeEpisodes.rows);
    expect(
      (await database.pool.query(`SELECT * FROM run_events WHERE run_id = $1`, [runId])).rows,
    ).toEqual(beforeEvents.rows);
  });
});
