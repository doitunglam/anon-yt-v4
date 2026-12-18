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
  interleave,
  outcome,
  type Outcome,
  type WorkerTestDatabase,
} from '../testing/pg-test-db.js';

// ROOT-FIX round 3 worker scenarios (specs/changes/series, docs/spec-standard.md §3): the
// round-2 verify report's P-G (with the retry job really running), P-I and the claim-error path
// (N-3), against Postgres with controlled interleavings. The owner's action is its committed
// effect, decided under the series row lock (design.md → Definitions → Committed effect).

let t: WorkerTestDatabase;
let events: RunEventStore;
const CHANNEL = 'ch_worker_r3';
const STALL = 'job stalled more than allowable limit';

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

// ---------------------------------------------------------------------------------------------
// Fixtures (same committed effects as series-plan.round2.pg.test.ts)

interface Fixture {
  seriesId: string;
  run1: string;
  checkpointer: MemorySaver;
  seen: string[];
}

const TERMINAL = ['completed', 'failed', 'cancelled'];

async function appendSeed(runId: string, seq: number, type: string, payload: object = {}) {
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, $2, $3, $4::jsonb, 't_seed')`,
    [runId, seq, type, JSON.stringify(payload)],
  );
}

async function drafting(): Promise<Fixture> {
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
  await appendSeed(run1, 1, 'queued');
  await t.pool.query(
    `UPDATE series SET plan_status = 'drafting', active_run_id = $2, plan_thread_id = $2 WHERE id = $1`,
    [seriesId, run1],
  );
  return { seriesId, run1, checkpointer: new MemorySaver(), seen: [] };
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

function startJob(f: Fixture): SeriesPlanJobData {
  return { kind: SERIES_PLAN_START_JOB, runId: f.run1, traceId: 'trace_w3', ...startFields(f) };
}

const resumeJob = (f: Fixture): SeriesPlanJobData => ({
  kind: SERIES_PLAN_RESUME_JOB,
  runId: f.run1,
  seriesId: f.seriesId,
  approved: true,
  threadId: f.run1,
  traceId: 'trace_w3',
});

function retryJob(f: Fixture, runId: string, failedTask: string): SeriesPlanJobData {
  return {
    kind: SERIES_PLAN_RETRY_JOB,
    runId,
    seriesId: f.seriesId,
    failedTask,
    threadId: f.run1,
    traceId: 'trace_w3',
    startInput: startFields(f),
  } as SeriesPlanJobData;
}

const passingModel = () => new FakeSeriesPlannerModel({ failRound1: false });

/** Processes a job the way worker.ts does: pickup (`ensureRunRow` for a start job), then the handler. */
async function process(
  f: Fixture,
  job: SeriesPlanJobData,
  opts: { model?: FakeSeriesPlannerModel; store?: SeriesPlanStore } = {},
) {
  const emitter: SeriesPlanEventEmitter = {
    emit: async (input, options) => {
      const event = await events.emit(input as never, options);
      f.seen.push(input.type === 'step' ? `step:${input.node}` : input.type);
      return event;
    },
    findLatestTraceId: (runId) => events.findLatestTraceId(runId),
  };
  if (job.kind === SERIES_PLAN_START_JOB) {
    await events.ensureRunRow(job.runId, `series-plan:${job.seriesId}`);
  }
  await executeSeriesPlanJob(job, {
    checkpointer: f.checkpointer,
    eventEmitter: emitter,
    seriesStore: opts.store ?? new SeriesPlanStore(t.gatedPool),
    modelPort: opts.model ?? passingModel(),
    workerId: 'worker_pg_r3',
  });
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

/** Committed effect of `retryPlanTask` (beginRetry): only when `failed` by a task failure. */
async function ownerRetry(seriesId: string): Promise<string | 'CONFLICT'> {
  return withClient(async (c) => {
    const locked = await c.query(
      `SELECT plan_status, failed_task, plan_review_run FROM series WHERE id = $1 FOR UPDATE`,
      [seriesId],
    );
    const row = locked.rows[0] as {
      plan_status: string;
      failed_task: string | null;
      plan_review_run: { passed: boolean } | null;
    };
    const checklistExhausted =
      row.failed_task === 'series.plan.review' && row.plan_review_run?.passed === false;
    if (row.plan_status !== 'failed' || !row.failed_task || checklistExhausted) return 'CONFLICT';
    const run2 = `run_${randomUUID()}`;
    await c.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`, [
      run2,
      `series-plan:${seriesId}`,
    ]);
    await c.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', '{}'::jsonb, 't_owner')`,
      [run2],
    );
    await c.query(
      `UPDATE series SET plan_status = 'drafting', active_run_id = $2, failed_task = NULL, failed_error = NULL WHERE id = $1`,
      [seriesId, run2],
    );
    return run2;
  });
}

/** Runs an owner's Approve committed on (design.md → Definitions → Approving, Agreement). */
const approvedRuns = new Set<string>();

/** Committed effect of `approvePlan`: approving = drafting on the same, still paused, run. */
async function ownerApprove(f: Fixture) {
  const res = await t.pool.query(
    `UPDATE series SET plan_status = 'drafting' WHERE id = $1 AND plan_status = 'proposed'
     RETURNING active_run_id`,
    [f.seriesId],
  );
  const runId = (res.rows[0] as { active_run_id: string } | undefined)?.active_run_id;
  expect(runId, 'the Approve committed').toBeTruthy();
  approvedRuns.add(runId!);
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

async function stepNodes(runId: string): Promise<string[]> {
  const res = await t.pool.query(
    `SELECT payload->>'node' AS node FROM run_events WHERE run_id = $1 AND type = 'step' ORDER BY seq`,
    [runId],
  );
  return res.rows.map((r: { node: string }) => r.node);
}

async function lastEvent(runId: string) {
  const res = await t.pool.query(
    `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [runId],
  );
  return res.rows[0] as { type: string; payload: Record<string, unknown> } | undefined;
}

async function runStatus(runId: string): Promise<string | null> {
  const res = await t.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
  return (res.rows[0] as { status: string } | undefined)?.status ?? null;
}

async function liveRuns(seriesId: string): Promise<string[]> {
  const res = await t.pool.query(
    `SELECT id FROM runs WHERE prompt = $1 AND status NOT IN ('completed', 'failed', 'cancelled')`,
    [`series-plan:${seriesId}`],
  );
  return res.rows.map((r: { id: string }) => r.id);
}

async function plannedEpisodes(seriesId: string): Promise<number> {
  const res = await t.pool.query(
    `SELECT count(*)::int AS n FROM episodes WHERE series_id = $1 AND status = 'planned'`,
    [seriesId],
  );
  return (res.rows[0] as { n: number }).n;
}

/**
 * design.md → Definitions → Agreement, tightened in round 3 (D1): `drafting` +
 * `awaiting_approval` agrees ONLY while an Approve of that same run committed and its resume job
 * has not claimed it (a claimed run is `running`).
 */
function agrees(planStatus: string, run: string | null, approveCommittedOnRun: boolean): boolean {
  switch (planStatus) {
    case 'drafting':
      return (
        run === 'queued' ||
        run === 'running' ||
        (run === 'awaiting_approval' && approveCommittedOnRun)
      );
    case 'proposed':
      return run === 'awaiting_approval';
    case 'approved':
      return run === 'completed' || run === 'cancelled';
    case 'failed':
      return run === 'failed';
    case 'none':
      return run === null || run === 'cancelled';
    default:
      return false;
  }
}

async function invariantViolation(seriesId: string): Promise<string | null> {
  const r = await row(seriesId);
  if (!r) return null;
  const active = r.active_run_id ? String(r.active_run_id) : null;
  const run = active ? await runStatus(active) : null;
  const live = await liveRuns(seriesId);
  if (live.length > 1) return `two live runs: ${live.join(', ')}`;
  if (!agrees(String(r.plan_status), run, active !== null && approvedRuns.has(active))) {
    return `series ${String(r.plan_status)} but its run is ${run ?? 'none'}`;
  }
  return null;
}

/** Holds the job before EVERY write or locking statement and reads the committed state at each hold. */
async function stepped<T>(
  seriesId: string,
  job: () => Promise<T>,
): Promise<{ result: Outcome<T>; violations: string[]; holds: number }> {
  const violations: string[] = [];
  let holds = 0;
  let armed = t.gate.arm();
  const result = outcome(job());
  for (;;) {
    const next = await Promise.race([
      armed.reached.then(() => 'held' as const),
      result.then(() => 'done' as const),
    ]);
    if (next === 'done') break;
    holds += 1;
    const v = await invariantViolation(seriesId);
    if (v) violations.push(v);
    const held = armed;
    armed = t.gate.arm();
    held.release();
  }
  t.gate.disarm();
  const v = await invariantViolation(seriesId);
  if (v) violations.push(`after the job: ${v}`);
  return { result: await result, violations: [...new Set(violations)], holds };
}

/** A store whose materialize write throws once (a task failure on series.plan.materialize). */
class FlakyMaterializeStore extends SeriesPlanStore {
  private thrown = false;
  override async approveAndMaterializeEpisodes(
    input: Parameters<SeriesPlanStore['approveAndMaterializeEpisodes']>[0],
  ) {
    if (!this.thrown) {
      this.thrown = true;
      throw new Error('connection reset');
    }
    return super.approveAndMaterializeEpisodes(input);
  }
}

const store = () => new SeriesPlanStore(t.pool);

// ---------------------------------------------------------------------------------------------

describe("REQ-series-021 the owner's Approve is durable (Postgres)", () => {
  it("[REQ-series-021.S5] a Retry after a failed resume materializes with the owner's Approve and never asks again", async () => {
    // Case A (P-G): the resume job claimed the run, then its worker died before the graph
    // checkpointed past approval_gate; BullMQ failed it as stalled.
    const a = await drafting();
    await process(a, startJob(a));
    await ownerApprove(a);
    const aSeq = (await eventTypes(a.run1)).length;
    await appendSeed(a.run1, aSeq + 1, 'resumed', { approved: true });
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [a.run1]);
    await store().failAbandonedRun({
      seriesId: a.seriesId,
      runId: a.run1,
      jobKind: SERIES_PLAN_RESUME_JOB,
      error: STALL,
    });

    // Case B: the resume job ran past the gate and its materialize write threw once.
    const b = await drafting();
    await process(b, startJob(b));
    await ownerApprove(b);
    expect(
      await outcome(process(b, resumeJob(b), { store: new FlakyMaterializeStore(t.gatedPool) })),
    ).toMatchObject({ ok: true });

    // Case C: BullMQ failed the resume job before its claim (run still awaiting_approval).
    const c = await drafting();
    await process(c, startJob(c));
    await ownerApprove(c);
    await store().failAbandonedRun({
      seriesId: c.seriesId,
      runId: c.run1,
      jobKind: SERIES_PLAN_RESUME_JOB,
      error: STALL,
    });

    for (const [name, f] of [
      ['A', a],
      ['B', b],
      ['C', c],
    ] as const) {
      expect(await row(f.seriesId), `case ${name}: failed on materialize`).toMatchObject({
        plan_status: 'failed',
        failed_task: 'series.plan.materialize',
      });
      expect(await runStatus(f.run1), `case ${name}: run_1 failed`).toBe('failed');

      const run2 = await ownerRetry(f.seriesId);
      expect(run2, `case ${name}: Retry accepted`).not.toBe('CONFLICT');
      const job = retryJob(f, String(run2), 'series.plan.materialize');
      const run = await stepped(f.seriesId, () => process(f, job));

      expect(run.result, `case ${name}: the retry job resolves`).toEqual({
        ok: true,
        value: undefined,
      });
      expect(run.violations, `case ${name}: series and run always agree`).toEqual([]);
      const types = await eventTypes(String(run2));
      expect(types, `case ${name}: never asks for approval again`).not.toContain(
        'awaiting_approval',
      );
      expect(types.slice(0, 2)).toEqual(['queued', 'running']);
      expect(types.at(-1), `case ${name}: run_2 completes`).toBe('completed');
      const nodes = await stepNodes(String(run2));
      expect(nodes).toContain('series.plan.materialize');
      for (const earlier of [
        'series.plan.draft',
        'series.plan.measure',
        'series.plan.review',
        'series.plan.revise',
      ]) {
        expect(nodes, `case ${name}: ${earlier} is not run again`).not.toContain(earlier);
      }
      expect(await runStatus(String(run2))).toBe('completed');
      expect(await row(f.seriesId), `case ${name}: approved`).toMatchObject({
        plan_status: 'approved',
        active_run_id: run2,
      });
      expect(await plannedEpisodes(f.seriesId), `case ${name}: 3 planned episodes`).toBe(3);
      expect(await liveRuns(f.seriesId)).toEqual([]);
    }
  });
});

describe('REQ-series-021 no false "worker stopped" (Postgres)', () => {
  it('[REQ-series-021.S7] closing an abandoned run says what BullMQ reported', async () => {
    // P-I: the job is alive, held before its draft save; BullMQ reports it failed because its
    // lock was lost (not stalled).
    const f = await drafting();
    const reason = `Missing lock for job ${f.run1}-series-plan-start. moveToFinished`;
    let closed: { type: string } | null = null;
    let afterClose: Record<string, unknown> | null = null;
    let eventsAfterClose: string[] = [];
    const r = await interleave(
      t,
      () => process(f, startJob(f)),
      async () => {
        closed = await store().failAbandonedRun({
          seriesId: f.seriesId,
          runId: f.run1,
          jobKind: SERIES_PLAN_START_JOB,
          error: reason,
        });
        afterClose = await row(f.seriesId);
        eventsAfterClose = await eventTypes(f.run1);
      },
      (sql) => f.seen.includes('step:series.plan.draft') && /^\s*update\s+series/i.test(sql),
    );

    expect(r.b.ok).toBe(true);
    expect(closed).toMatchObject({ type: 'failed' });
    expect(afterClose).toMatchObject({
      plan_status: 'failed',
      failed_task: 'series.plan.draft',
      failed_error: `The job failed while running series.plan.draft: ${reason}`,
    });
    expect(String(afterClose!['failed_error'])).not.toMatch(/worker stopped/i);
    expect((await lastEvent(f.run1))?.payload.error).not.toMatch(/worker stopped/i);
    // The live job then goes on and writes nothing more.
    expect(r.a).toEqual({ ok: true, value: undefined });
    expect(await eventTypes(f.run1)).toEqual(eventsAfterClose);
    expect((await eventTypes(f.run1)).at(-1)).toBe('failed');
    expect(await runStatus(f.run1)).toBe('failed');
    expect(await row(f.seriesId)).toEqual(afterClose);

    // Second case: BullMQ's stall reason.
    const g = await drafting();
    await appendSeed(g.run1, 2, 'running');
    await appendSeed(g.run1, 3, 'step', { node: 'series.plan.draft' });
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [g.run1]);
    await store().failAbandonedRun({
      seriesId: g.seriesId,
      runId: g.run1,
      jobKind: SERIES_PLAN_START_JOB,
      error: STALL,
    });
    expect(await row(g.seriesId)).toMatchObject({
      plan_status: 'failed',
      failed_error: 'The worker stopped while running series.plan.draft',
    });
  });
});

describe('REQ-series-021 the claim path never leaves a dead item (Postgres)', () => {
  it('[REQ-series-021.S8] a failed claim never leaves the series drafting on a run no job serves', async () => {
    const CLAIM_ERROR = 'connection terminated unexpectedly';

    // Case A: start job of a queued run.
    const a = await drafting();
    // Case B: retry job of a queued retry run, after a task failure of run_1.
    const b = await drafting();
    await outcome(
      process(b, startJob(b), {
        model: new FakeSeriesPlannerModel({
          failRound1: false,
          failTaskOnce: 'series.plan.review',
          failErrorMessage: 'Model timeout',
        }),
      }),
    );
    expect((await row(b.seriesId))?.plan_status).toBe('failed');
    const bRun2 = String(await ownerRetry(b.seriesId));
    // Case C: resume job of an approving run.
    const c = await drafting();
    await process(c, startJob(c));
    await ownerApprove(c);

    const cases: Array<[string, Fixture, SeriesPlanJobData, string]> = [
      ['A', a, startJob(a), 'series.plan.draft'],
      ['B', b, retryJob(b, bRun2, 'series.plan.review'), 'series.plan.review'],
      ['C', c, resumeJob(c), 'series.plan.materialize'],
    ];
    for (const [name, f, job, task] of cases) {
      let fired = false;
      void t.gate
        .failNext((sql) => /^\s*insert\s+into\s+"?run_events"?/i.test(sql), CLAIM_ERROR)
        .failed.then(() => (fired = true));
      const result = await outcome(process(f, job));
      t.gate.disarm();
      await new Promise((r) => setImmediate(r));
      expect(fired, `case ${name}: the claim's event insert was sent and failed`).toBe(true);

      const runId = job.runId;
      const afterJob = await row(f.seriesId);
      const statusAfterJob = await runStatus(runId);
      if (result.ok) {
        // Resolved: it must have failed the run and the series together.
        expect(
          afterJob?.plan_status === 'drafting' &&
            (statusAfterJob === 'queued' || statusAfterJob === 'awaiting_approval'),
          `case ${name}: the job resolved and left the series drafting on a ${statusAfterJob} run no job serves`,
        ).toBe(false);
      } else {
        // Rejected: BullMQ ends the job failed and the worker closes the run.
        await store().failAbandonedRun({
          seriesId: f.seriesId,
          runId,
          jobKind: job.kind,
          failedTask: job.kind === SERIES_PLAN_RETRY_JOB ? job.failedTask : undefined,
          error: (result.error as Error).message,
        });
      }

      expect(await runStatus(runId), `case ${name}: run failed`).toBe('failed');
      expect((await lastEvent(runId))?.type, `case ${name}: last event`).toBe('failed');
      expect(await row(f.seriesId), `case ${name}: series failed`).toMatchObject({
        plan_status: 'failed',
        failed_task: task,
        active_run_id: runId,
      });
      expect(await liveRuns(f.seriesId), `case ${name}: no live run`).toEqual([]);
      const types = await eventTypes(runId);
      expect(types.filter((x) => TERMINAL.includes(x))).toHaveLength(1);
    }
  });
});
