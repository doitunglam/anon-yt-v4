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
  type LockedEpisodeInfo,
} from '@aio/domain-agent';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunEventStore } from '../run/event-store.js';
import { executeSeriesPlanJob, type SeriesPlanEventEmitter } from './series-plan-handler.js';
import { SeriesPlanStore } from './series-plan-store.js';
import {
  createWorkerTestDatabase,
  interleave,
  type WorkerTestDatabase,
} from '../testing/pg-test-db.js';

// Postgres scenario tests of the worker side of specs/changes/series (docs/spec-standard.md §3).
// The worker job runs on the gated pool and is held at a chosen write (design.md → Definitions →
// Held at its lock); the owner's action is applied as its committed effect (the REQ-series-017
// transaction the API commits) on the ungated pool.

let t: WorkerTestDatabase;
let events: RunEventStore;
let ownerEvents: RunEventStore;
const CHANNEL = 'ch_worker';

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  events = new RunEventStore(t.gatedPool, t.redisUrl);
  ownerEvents = new RunEventStore(t.pool, t.redisUrl);
  await t.pool.query(
    `INSERT INTO channels (id, name, niche) VALUES ($1, 'Anon Analyst', 'finance')`,
    [CHANNEL],
  );
}, 60_000);

afterAll(async () => {
  await events?.close();
  await ownerEvents?.close();
  await t?.close();
});

// ---------------------------------------------------------------------------------------------
// Fixtures

interface Fixture {
  seriesId: string;
  run1: string;
  checkpointer: MemorySaver;
  /** Every event type the worker appended, in order, as `type` or `step:<node>`. */
  seen: string[];
  /** Set once `ensureRunRow` of a start job has returned (the first event append comes next). */
  rowEnsured: boolean;
}

async function insertRun(runId: string, seriesId: string, status: string, types: string[]) {
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)`, [
    runId,
    status,
    `series-plan:${seriesId}`,
  ]);
  for (const [i, type] of types.entries()) {
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, $2, $3, '{}'::jsonb, 't_seed')`,
      [runId, i + 1, type],
    );
  }
}

/** `ser_x` drafting on a fresh queued run `run1` (the state `startPlan` commits). */
async function drafting(): Promise<Fixture> {
  const seriesId = `ser_${randomUUID()}`;
  const run1 = `run_${randomUUID()}`;
  await t.pool.query(
    `INSERT INTO series (id, channel_id, title, topic, episode_count) VALUES ($1, $2, 'Hidden Balance Sheets', 'Leases', 3)`,
    [seriesId, CHANNEL],
  );
  await insertRun(run1, seriesId, 'queued', ['queued']);
  await t.pool.query(
    `UPDATE series SET plan_status = 'drafting', active_run_id = $2, plan_thread_id = $2 WHERE id = $1`,
    [seriesId, run1],
  );
  return { seriesId, run1, checkpointer: new MemorySaver(), seen: [], rowEnsured: false };
}

function startJob(
  f: Fixture,
  overrides: Partial<SeriesPlanStartJobData> = {},
): SeriesPlanStartJobData {
  return {
    kind: SERIES_PLAN_START_JOB,
    runId: f.run1,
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
    traceId: 'trace_w',
    ...overrides,
  };
}

/** Processes a job the way worker.ts does (ensureRunRow for a start job, then the handler). */
async function process(
  f: Fixture,
  job: SeriesPlanJobData,
  model = new FakeSeriesPlannerModel({ failRound1: false }),
) {
  const emitter: SeriesPlanEventEmitter = {
    emit: async (input) => {
      const event = await events.emit(input as never);
      f.seen.push(input.type === 'step' ? `step:${input.node}` : input.type);
      return event;
    },
    findLatestTraceId: (runId) => events.findLatestTraceId(runId),
  };
  if (job.kind === SERIES_PLAN_START_JOB) {
    await events.ensureRunRow(job.runId, `series-plan:${job.seriesId}`);
    f.rowEnsured = true;
  }
  await executeSeriesPlanJob(job, {
    checkpointer: f.checkpointer,
    eventEmitter: emitter,
    seriesStore: new SeriesPlanStore(t.gatedPool),
    modelPort: model,
    workerId: 'worker_pg',
  });
}

/** Committed effect of `series.approvePlan` (REQ-series-008 M1): approving = drafting on the same run. */
async function ownerApprove(f: Fixture) {
  await t.pool.query(
    `UPDATE series SET plan_status = 'drafting' WHERE id = $1 AND plan_status = 'proposed'`,
    [f.seriesId],
  );
}

/** Committed effect of `series.reworkPlan` (REQ-series-009 M2/M3): new run, active run cancelled. */
async function ownerRework(seriesId: string, activeRun: string): Promise<string> {
  const run2 = `run_${randomUUID()}`;
  await insertRun(run2, seriesId, 'queued', ['queued']);
  await ownerEvents.emit({
    type: 'cancelled',
    runId: activeRun,
    traceId: 't_owner',
    reason: 'Rework requested by owner',
  } as never);
  await t.pool.query(
    `UPDATE series SET plan_status = 'drafting', active_run_id = $2, plan_thread_id = $2,
       plan_review_run = NULL, failed_task = NULL, failed_error = NULL WHERE id = $1`,
    [seriesId, run2],
  );
  return run2;
}

/** Committed effect of `series.delete` (REQ-series-018 M1): active run cancelled, row gone. */
async function ownerDelete(seriesId: string, activeRun: string) {
  await ownerEvents.emit({
    type: 'cancelled',
    runId: activeRun,
    traceId: 't_owner',
    reason: 'Series deleted',
  } as never);
  await t.pool.query(`DELETE FROM series WHERE id = $1`, [seriesId]);
}

async function row(seriesId: string) {
  const res = await t.pool.query(
    `SELECT plan_status, plan, plan_review_run, active_run_id, plan_thread_id, failed_task, failed_error
     FROM series WHERE id = $1`,
    [seriesId],
  );
  return (res.rows[0] as Record<string, unknown> | undefined) ?? null;
}

async function eventTypes(runId: string): Promise<string[]> {
  const res = await t.pool.query(`SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq`, [
    runId,
  ]);
  return res.rows.map((r: { type: string }) => r.type);
}

async function runStatus(runId: string): Promise<string | null> {
  const res = await t.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
  return (res.rows[0] as { status: string } | undefined)?.status ?? null;
}

async function episodes(seriesId: string) {
  const res = await t.pool.query(
    `SELECT id, "order", title, question, pitch, status, updated_at FROM episodes WHERE series_id = $1 ORDER BY "order", created_at`,
    [seriesId],
  );
  return res.rows as Array<{ id: string; order: number; title: string; status: string }>;
}

async function insertEpisode(
  seriesId: string,
  order: number,
  status: string,
  id = `ep_${randomUUID()}`,
) {
  await t.pool.query(
    `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
     VALUES ($1, $2, $3, $4, $5, 'Q?', 'P', $6)`,
    [id, seriesId, CHANNEL, order, `Kept ${order}`, status],
  );
  return id;
}

/** Drives `run1` to `proposed` (unheld), then commits the owner's approve: the series is approving. */
async function approving(f: Fixture, job = startJob(f)) {
  await process(f, job);
  expect((await row(f.seriesId))?.plan_status).toBe('proposed');
  await ownerApprove(f);
}

const resumeJob = (f: Fixture): SeriesPlanJobData => ({
  kind: SERIES_PLAN_RESUME_JOB,
  runId: f.run1,
  seriesId: f.seriesId,
  approved: true,
  threadId: f.run1,
  traceId: 'trace_w',
});

// ---------------------------------------------------------------------------------------------

describe('REQ-series-016 job writes are compare-and-set on the active run (Postgres)', () => {
  it("[REQ-series-016.S1] the owner reworks while the job's draft save is held", async () => {
    const f = await drafting();
    let run2 = '';
    const r = await interleave(
      t,
      () => process(f, startJob(f)),
      async () => {
        run2 = await ownerRework(f.seriesId, f.run1);
      },
      () => f.seen.includes('step:series.plan.draft'),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a).toEqual({ ok: true, value: undefined });
    expect(await row(f.seriesId)).toEqual({
      plan_status: 'drafting',
      plan: null,
      plan_review_run: null,
      active_run_id: run2,
      plan_thread_id: run2,
      failed_task: null,
      failed_error: null,
    });
    expect(await runStatus(f.run1)).toBe('cancelled');
    expect((await eventTypes(f.run1)).at(-1)).toBe('cancelled');
    expect(await eventTypes(f.run1)).not.toContain('failed');
  });

  it("[REQ-series-016.S2] the owner deletes the series while the job's proposed write is held", async () => {
    const f = await drafting();
    const r = await interleave(
      t,
      () => process(f, startJob(f)),
      () => ownerDelete(f.seriesId, f.run1),
      () => f.seen.includes('step:series.plan.review'),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a).toEqual({ ok: true, value: undefined });
    expect(await row(f.seriesId)).toBeNull();
    expect((await eventTypes(f.run1)).at(-1)).toBe('cancelled');
  });

  it('[REQ-series-016.S3] the owner reworks while materialize is held', async () => {
    const f = await drafting();
    await approving(f);
    const kept = [
      await insertEpisode(f.seriesId, 10, 'planned'),
      await insertEpisode(f.seriesId, 11, 'planned'),
    ];
    let run2 = '';
    const r = await interleave(
      t,
      () => process(f, resumeJob(f)),
      async () => {
        run2 = await ownerRework(f.seriesId, f.run1);
      },
      () => f.seen.includes('step:series.plan.materialize'),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a.ok).toBe(true);
    expect((await episodes(f.seriesId)).map((e) => e.id)).toEqual(kept);
    expect(await row(f.seriesId)).toMatchObject({ plan_status: 'drafting', active_run_id: run2 });
  });

  it('[REQ-series-016.S4] the owner deletes the series while materialize is held', async () => {
    const f = await drafting();
    await approving(f);
    const r = await interleave(
      t,
      () => process(f, resumeJob(f)),
      () => ownerDelete(f.seriesId, f.run1),
      () => f.seen.includes('step:series.plan.materialize'),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a).toEqual({ ok: true, value: undefined });
    expect(await episodes(f.seriesId)).toEqual([]);
    expect(await runStatus(f.run1)).toBe('cancelled');
    expect(await eventTypes(f.run1)).not.toContain('failed');
    expect((await eventTypes(f.run1)).at(-1)).toBe('cancelled');
  });

  it('[REQ-series-016.S5] the owner reworks while the first event append is held', async () => {
    const f = await drafting();
    const r = await interleave(
      t,
      () => process(f, startJob(f)),
      () => ownerRework(f.seriesId, f.run1),
      () => f.rowEnsured,
    );

    expect(r.b.ok).toBe(true);
    expect(r.a.ok).toBe(true);
    const types = await eventTypes(f.run1);
    expect(types.at(-1)).toBe('cancelled');
    expect(types).not.toContain('step');
    expect((await row(f.seriesId))?.plan).toBeNull();
  });

  it('[REQ-series-016.S6] the owner deletes the series while a step append is held', async () => {
    const f = await drafting();
    const r = await interleave(
      t,
      () => process(f, startJob(f)),
      () => ownerDelete(f.seriesId, f.run1),
      () => f.seen.includes('running'),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a).toEqual({ ok: true, value: undefined });
    expect((await eventTypes(f.run1)).at(-1)).toBe('cancelled');
  });

  it('[REQ-series-016.S7] a job picked up for a cancelled run does nothing', async () => {
    const f = await drafting();
    const run2 = await ownerRework(f.seriesId, f.run1);
    const before = await row(f.seriesId);

    await process(f, startJob(f));

    expect(await eventTypes(f.run1)).toEqual(['queued', 'cancelled']);
    expect(await runStatus(f.run1)).toBe('cancelled');
    expect(f.seen.filter((s) => s.startsWith('step:'))).toEqual([]);
    expect(await row(f.seriesId)).toEqual(before);
    expect(before?.active_run_id).toBe(run2);
  });

  it('[REQ-series-016.S8] a late retry job never puts the series back into drafting', async () => {
    const f = await drafting();
    // run_1 failed; Retry created run_2 on run_1's plan thread; Rework created run_3 (run_2 cancelled);
    // run_3 failed on a task error.
    await ownerEvents.emit({
      type: 'failed',
      runId: f.run1,
      traceId: 't',
      error: 'Model timeout',
      failedTask: 'series.plan.review',
    } as never);
    const run2 = `run_${randomUUID()}`;
    await insertRun(run2, f.seriesId, 'queued', ['queued']);
    await t.pool.query(
      `UPDATE series SET plan_status = 'drafting', active_run_id = $2 WHERE id = $1`,
      [f.seriesId, run2],
    );
    const run3 = await ownerRework(f.seriesId, run2);
    await ownerEvents.emit({
      type: 'failed',
      runId: run3,
      traceId: 't',
      error: 'Model timeout',
      failedTask: 'series.plan.draft',
    } as never);
    await t.pool.query(
      `UPDATE series SET plan_status = 'failed', failed_task = 'series.plan.draft', failed_error = 'Model timeout' WHERE id = $1`,
      [f.seriesId],
    );
    const before = await row(f.seriesId);

    await process(f, {
      kind: SERIES_PLAN_RETRY_JOB,
      runId: run2,
      seriesId: f.seriesId,
      failedTask: 'series.plan.review',
      threadId: f.run1,
      traceId: 'trace_w',
    }).catch(() => {});

    expect(await row(f.seriesId)).toEqual(before);
    expect(before).toMatchObject({
      plan_status: 'failed',
      active_run_id: run3,
      failed_task: 'series.plan.draft',
    });
    expect((await eventTypes(run2)).at(-1)).toBe('cancelled');
  });
});

describe('REQ-series-018 / REQ-series-012 / REQ-series-009 worker writes (Postgres)', () => {
  it('[REQ-series-018.S3] the job of a deleted series writes nothing', async () => {
    const f = await drafting();
    await ownerDelete(f.seriesId, f.run1);

    await process(f, startJob(f)).catch(() => {});

    expect(await row(f.seriesId)).toBeNull();
    expect(await episodes(f.seriesId)).toEqual([]);
    expect(await eventTypes(f.run1)).toEqual(['queued', 'cancelled']);
  });

  it('[REQ-series-012.S2] a resume job delivered twice materializes once', async () => {
    const f = await drafting();
    await approving(f);
    await process(f, resumeJob(f));
    const eps = await episodes(f.seriesId);
    const types = await eventTypes(f.run1);
    expect(types.at(-1)).toBe('completed');
    expect(eps.length).toBeGreaterThan(0);

    await process(f, resumeJob(f)).catch(() => {});

    expect(await episodes(f.seriesId)).toEqual(eps);
    expect(await eventTypes(f.run1)).toEqual(types);
  });

  function locked(id: string, order: number): LockedEpisodeInfo {
    return { id, order, title: `Kept ${order}`, question: 'Q?', status: 'scripting' };
  }

  it('[REQ-series-009.S5] materializing a reworked plan preserves started episodes', async () => {
    const f = await drafting();
    const started = await insertEpisode(f.seriesId, 1, 'scripting', 'ep_started_' + randomUUID());
    const oldPlanned = [
      await insertEpisode(f.seriesId, 2, 'planned'),
      await insertEpisode(f.seriesId, 3, 'planned'),
    ];
    const startedBefore = (await episodes(f.seriesId)).find((e) => e.id === started);

    await approving(
      f,
      startJob(f, {
        mode: 'rework',
        ownerNotes: 'Sharper',
        episodeCount: 2,
        lockedEpisodes: [locked(started, 1)],
      }),
    );
    await process(f, resumeJob(f));

    const after = await episodes(f.seriesId);
    expect(after.find((e) => e.id === started)).toEqual(startedBefore);
    expect(after.some((e) => oldPlanned.includes(e.id))).toBe(false);
    expect(after.filter((e) => e.status === 'planned')).toHaveLength(2);
  });

  it('[REQ-series-009.S6] new episodes never reuse a kept episode order', async () => {
    const f = await drafting();
    const started = await insertEpisode(f.seriesId, 2, 'scripting', 'ep_started_' + randomUUID());

    await approving(
      f,
      startJob(f, {
        mode: 'rework',
        ownerNotes: 'More',
        episodeCount: 3,
        lockedEpisodes: [locked(started, 2)],
      }),
    );
    await process(f, resumeJob(f));

    const after = await episodes(f.seriesId);
    const planned = after.filter((e) => e.status === 'planned');
    expect(planned.map((e) => e.order)).toEqual([3, 4, 5]);
    const orders = after.map((e) => e.order);
    expect(new Set(orders).size).toBe(orders.length);
  });
});
