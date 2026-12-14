import {
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  type SeriesPlanJobData,
  type SeriesPlanStartJobData,
} from '@aio/agent-events';
import {
  FakeSeriesPlannerModel,
  MemorySaver,
  SERIES_PLAN_DEFAULT_CHECKLIST,
} from '@aio/domain-agent';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunEventStore } from '../run/event-store.js';
import { executeSeriesPlanJob, type SeriesPlanEventEmitter } from './series-plan-handler.js';
import { SeriesPlanStore } from './series-plan-store.js';
import {
  createWorkerTestDatabase,
  outcome,
  type WorkerTestDatabase,
} from '../testing/pg-test-db.js';

// ROOT-FIX round 5 worker scenario (specs/changes/series REQ-series-011 M7, N7; REQ-series-021
// M13, N9): D6 — a checkpointer read error (getTuple throwing) on a retry job is a job failure,
// never "no checkpoint". It records failed on the retried task (series.plan.materialize for an
// approved run), never restarts from draft, never emits awaiting_approval, and never leaves the
// series drafting on an awaiting_approval run.

let t: WorkerTestDatabase;
let events: RunEventStore;
const CHANNEL = 'ch_worker_r5';

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  events = new RunEventStore(t.gatedPool, t.redisUrl);
  await t.pool.query(
    `INSERT INTO channels (id, name, niche) VALUES ($1, 'Anon Analyst', 'finance')`,
    [CHANNEL],
  );
}, 60_000);

afterAll(async () => {
  await events?.close();
  await t?.close();
});

interface Fixture {
  seriesId: string;
  run1: string;
  checkpointer: MemorySaver;
}

function startFields(f: Fixture): Omit<SeriesPlanStartJobData, 'kind' | 'runId' | 'traceId'> {
  return {
    seriesId: f.seriesId,
    channelId: CHANNEL,
    title: 'Hidden Balance Sheets',
    topic: 'Leases',
    episodeCount: 3,
    channelBrief: 'Channel: Anon Analyst',
    customFields: {},
    planBrief: 'Plan brief',
    checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
    approver: 'owner',
    mode: 'initial',
    lockedEpisodes: [],
    maxRounds: 3,
  };
}

function cloneCheckpointer(src: MemorySaver): MemorySaver {
  const cp = new MemorySaver();
  cp.storage = structuredClone(src.storage);
  cp.writes = structuredClone(src.writes);
  return cp;
}

function makeEmitter(): SeriesPlanEventEmitter {
  return {
    emit: (input, options) => events.emit(input as never, options),
    findLatestTraceId: (runId) => events.findLatestTraceId(runId),
  };
}

async function withClient<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await t.pool.connect();
  try {
    await c.query('BEGIN');
    const value = await fn(c);
    await c.query('COMMIT');
    return value;
  } catch (error) {
    await c.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}

async function setupApprovedFailedOnMaterialize(): Promise<Fixture> {
  const seriesId = `ser_${randomUUID()}`;
  const run1 = `run_${randomUUID()}`;
  await t.pool.query(
    `INSERT INTO series (id, channel_id, title, topic, episode_count) VALUES ($1, $2, 'Hidden Balance Sheets', 'Leases', 3)`,
    [seriesId, CHANNEL],
  );
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`, [
    run1,
    `series-plan:${seriesId}`,
  ]);
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', '{}'::jsonb, 't_seed')`,
    [run1],
  );
  await t.pool.query(
    `UPDATE series SET plan_status = 'drafting', active_run_id = $2, plan_thread_id = $2 WHERE id = $1`,
    [seriesId, run1],
  );

  const f: Fixture = { seriesId, run1, checkpointer: new MemorySaver() };
  const startJob: SeriesPlanJobData = {
    kind: SERIES_PLAN_START_JOB,
    runId: run1,
    traceId: 'trace_w5',
    ...startFields(f),
  };
  await executeSeriesPlanJob(startJob, {
    checkpointer: f.checkpointer,
    eventEmitter: makeEmitter(),
    seriesStore: new SeriesPlanStore(t.pool),
    modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
    workerId: 'worker_pg_r5',
  });

  // Owner approves run_1 (committed effect of approvePlan).
  const approved = await t.pool.query(
    `UPDATE series SET plan_status = 'drafting' WHERE id = $1 AND plan_status = 'proposed' RETURNING active_run_id`,
    [seriesId],
  );
  expect(approved.rows[0]?.active_run_id).toBe(run1);

  // Resume job fails on series.plan.materialize (on a cloned checkpointer so f.checkpointer stays at interrupt).
  const failingStore = new SeriesPlanStore(t.pool);
  failingStore.markProposed = async () => {
    throw new Error('connection reset');
  };
  await executeSeriesPlanJob(
    {
      kind: SERIES_PLAN_RESUME_JOB,
      runId: run1,
      seriesId,
      approved: true,
      threadId: run1,
      traceId: 'trace_w5',
    },
    {
      checkpointer: cloneCheckpointer(f.checkpointer),
      eventEmitter: makeEmitter(),
      seriesStore: failingStore,
      workerId: 'worker_pg_r5',
    },
  );
  const s = (
    await t.pool.query(`SELECT plan_status, failed_task FROM series WHERE id = $1`, [seriesId])
  ).rows[0] as { plan_status: string; failed_task: string | null };
  expect(s).toEqual({ plan_status: 'failed', failed_task: 'series.plan.materialize' });

  return f;
}

async function ownerRetry(seriesId: string): Promise<string> {
  return withClient(async (c) => {
    const locked = await c.query(
      `SELECT plan_status, failed_task FROM series WHERE id = $1 FOR UPDATE`,
      [seriesId],
    );
    const row = locked.rows[0] as { plan_status: string; failed_task: string | null };
    expect(row.plan_status).toBe('failed');
    expect(row.failed_task).toBe('series.plan.materialize');
    const nextRun = `run_${randomUUID()}`;
    await c.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`, [
      nextRun,
      `series-plan:${seriesId}`,
    ]);
    await c.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', '{}'::jsonb, 't_owner')`,
      [nextRun],
    );
    await c.query(
      `UPDATE series SET plan_status = 'drafting', active_run_id = $2, failed_task = NULL, failed_error = NULL WHERE id = $1`,
      [seriesId, nextRun],
    );
    return nextRun;
  });
}

async function readSeries(seriesId: string) {
  return (
    await t.pool.query(
      `SELECT plan_status, active_run_id, failed_task, failed_error FROM series WHERE id = $1`,
      [seriesId],
    )
  ).rows[0] as {
    plan_status: string;
    active_run_id: string | null;
    failed_task: string | null;
    failed_error: string | null;
  };
}

async function readRun(runId: string) {
  return (await t.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0] as {
    status: string;
  };
}

async function readEvents(runId: string) {
  return (
    await t.pool.query(
      `SELECT seq, type, payload FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    )
  ).rows as Array<{ seq: number; type: string; payload: Record<string, unknown> }>;
}

async function liveRuns(seriesId: string) {
  return (
    await t.pool.query(
      `SELECT id, status FROM runs WHERE prompt = $1 AND status NOT IN ('completed', 'failed', 'cancelled')`,
      [`series-plan:${seriesId}`],
    )
  ).rows as Array<{ id: string; status: string }>;
}

describe('REQ-series-011 checkpointer read error on retry is a job failure (Postgres)', () => {
  it('[REQ-series-011.S9] a checkpointer read error on a materialize retry fails cleanly on materialize', async () => {
    const f = await setupApprovedFailedOnMaterialize();
    const run2 = await ownerRetry(f.seriesId);

    // Transient getTuple error on the first call ONLY (the retry pre-check).
    const cp = cloneCheckpointer(f.checkpointer);
    let threw = false;
    const origGet = cp.getTuple.bind(cp);
    cp.getTuple = async (config) => {
      if (!threw) {
        threw = true;
        throw new Error('transient checkpointer read error');
      }
      return origGet(config);
    };

    const retryRes = await outcome(
      executeSeriesPlanJob(
        {
          kind: SERIES_PLAN_RETRY_JOB,
          runId: run2,
          seriesId: f.seriesId,
          failedTask: 'series.plan.materialize',
          threadId: f.run1,
          traceId: 'trace_w5',
          startInput: startFields(f),
        } as SeriesPlanJobData,
        {
          checkpointer: cp,
          eventEmitter: makeEmitter(),
          seriesStore: new SeriesPlanStore(t.pool),
          modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
          workerId: 'worker_pg_r5',
        },
      ),
    );

    expect(threw, 'getTuple threw once').toBe(true);
    expect(retryRes.ok, 'retry job recorded failure cleanly without unhandled throw').toBe(true);

    const sAfter = await readSeries(f.seriesId);
    const r2After = await readRun(run2);
    const ev2 = await readEvents(run2);
    const ev2Labels = ev2.map((e) => (e.type === 'step' ? `step:${String(e.payload.node)}` : e.type));

    // Must fail cleanly on series.plan.materialize.
    expect(sAfter).toEqual({
      plan_status: 'failed',
      active_run_id: run2,
      failed_task: 'series.plan.materialize',
      failed_error: 'transient checkpointer read error',
    });
    expect(r2After.status).toBe('failed');
    expect(ev2.at(-1)?.type).toBe('failed');
    expect(ev2.at(-1)?.payload.failedTask).toBe('series.plan.materialize');
    expect(ev2.at(-1)?.payload.error).toBe('transient checkpointer read error');

    // Negative checks (N7): never restarts from draft, never emits awaiting_approval, never wedges.
    expect(ev2Labels, 'never restarts from series.plan.draft').not.toContain(
      'step:series.plan.draft',
    );
    expect(ev2Labels, 'never emits awaiting_approval').not.toContain('awaiting_approval');
    expect(sAfter.plan_status).not.toBe('drafting');
    expect(r2After.status).not.toBe('awaiting_approval');
    expect(await liveRuns(f.seriesId), 'no live run remains').toEqual([]);

    // Follow-up Retry (run_3) with checkpointer working again reaches approved with 3 episodes.
    const run3 = await ownerRetry(f.seriesId);
    const retry3Res = await outcome(
      executeSeriesPlanJob(
        {
          kind: SERIES_PLAN_RETRY_JOB,
          runId: run3,
          seriesId: f.seriesId,
          failedTask: 'series.plan.materialize',
          threadId: f.run1,
          traceId: 'trace_w5',
          startInput: startFields(f),
        } as SeriesPlanJobData,
        {
          checkpointer: cp,
          eventEmitter: makeEmitter(),
          seriesStore: new SeriesPlanStore(t.pool),
          modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
          workerId: 'worker_pg_r5',
        },
      ),
    );
    expect(retry3Res.ok).toBe(true);
    const sFinal = await readSeries(f.seriesId);
    const r3Final = await readRun(run3);
    const ev3 = await readEvents(run3);
    const epCount = Number(
      (
        await t.pool.query(
          `SELECT COUNT(*)::int AS n FROM episodes WHERE series_id = $1 AND status = 'planned'`,
          [f.seriesId],
        )
      ).rows[0]?.n,
    );
    expect(sFinal.plan_status).toBe('approved');
    expect(r3Final.status).toBe('completed');
    expect(epCount).toBe(3);
    expect(ev3.map((e) => e.type)).not.toContain('awaiting_approval');
  }, 60_000);
});
