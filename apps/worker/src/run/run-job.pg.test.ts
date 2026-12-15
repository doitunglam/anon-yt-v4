import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import type { Logger } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from '../testing/pg-test-db.js';
import { RunEventStore } from './event-store.js';
import { runResumeJob, runStartJob } from './run-job.js';

let database: WorkerTestDatabase;

beforeAll(async () => {
  database = await createWorkerTestDatabase();
}, 60_000);

afterAll(async () => {
  await database?.close();
});

function silentLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(),
  } as unknown as Logger;
}

describe('Generic worker Series run guard', () => {
  it('[REQ-series-005.S4] generic start and resume jobs write nothing for a Series plan run', async () => {
    const channelId = randomUUID();
    const seriesId = randomUUID();
    const runId = randomUUID();
    await database.pool.query(
      `INSERT INTO channels (id, name, niche) VALUES ($1, 'Guard Channel', 'finance')`,
      [channelId],
    );
    await database.pool.query(
      `INSERT INTO runs (id, kind, status, prompt) VALUES ($1, 'series_plan', 'awaiting_approval', $2)`,
      [runId, `series-plan:${seriesId}`],
    );
    await database.pool.query(
      `INSERT INTO series (id, channel_id, title, plan_status, active_run_id) VALUES ($1, $2, 'Guard Series', 'proposed', $3)`,
      [seriesId, channelId, runId],
    );
    await database.pool.query(`UPDATE runs SET series_id = $2 WHERE id = $1`, [runId, seriesId]);
    await database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', '{}'::jsonb, 't_1')`,
      [runId],
    );
    await database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 2, 'awaiting_approval', '{"prompt":"Approve"}'::jsonb, 't_1')`,
      [runId],
    );

    const beforeEvents = await database.pool.query(
      `SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq`,
      [runId],
    );
    const beforeRun = await database.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);

    const published: unknown[] = [];
    const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379/8';
    const eventStore = new RunEventStore(database.pool, redisUrl);
    vi.spyOn(eventStore, 'publish').mockImplementation(async (event) => {
      published.push(event);
    });
    const graphInvoke = vi.fn(async () => ({ output: 'generic graph ran' }));
    const deps = {
      workerId: 'worker-guard-test',
      eventStore,
      controlListener: {
        subscribeCancel: vi.fn(async () => async () => {}),
      },
      graphFactory: vi.fn(() => ({ invoke: graphInvoke })) as never,
      logger: silentLogger(),
      stepDelayMs: 0,
    };

    await runResumeJob(deps, {
      id: 'job-resume-1',
      name: 'resume',
      data: { kind: 'resume', runId, approved: true, note: 'wrong path' },
    } as unknown as Job);

    await runStartJob(deps, {
      id: 'job-start-1',
      name: 'start',
      data: { kind: 'start', runId, prompt: 'wrong start' },
    } as unknown as Job);

    await eventStore.close();

    const afterEvents = await database.pool.query(
      `SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq`,
      [runId],
    );
    const afterRun = await database.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);

    expect(graphInvoke).not.toHaveBeenCalled();
    expect(published).toEqual([]);
    expect(afterEvents.rows).toEqual(beforeEvents.rows);
    expect(afterRun.rows).toEqual(beforeRun.rows);
  });
});
