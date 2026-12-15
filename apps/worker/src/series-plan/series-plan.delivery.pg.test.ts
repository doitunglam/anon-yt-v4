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
  type SeriesPlan,
  type SeriesPlanDraftInput,
} from '@aio/domain-agent';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkerConfig } from '../bootstrap/config.js';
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

// ROOT-FIX round 2 worker scenarios (specs/changes/series, docs/spec-standard.md §3): the
// verify report's Postgres interleavings P-A…P-E, the invariant of REQ-series-020 and the
// at-least-once delivery rules of REQ-series-021. The worker job runs on the gated pool; the
// owner's action is its committed effect, decided under the series row lock like the API's
// repository method (design.md → Definitions → Committed effect).

let t: WorkerTestDatabase;
let events: RunEventStore;
const CHANNEL = 'ch_worker_r2';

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
// Fixtures

interface Fixture {
  seriesId: string;
  run1: string;
  checkpointer: MemorySaver;
  seen: string[];
}

const TERMINAL = ['completed', 'failed', 'cancelled'];

async function insertRun(runId: string, seriesId: string, status: string, types: string[]) {
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)`, [
    runId,
    status,
    `series-plan:${seriesId}`,
  ]);
  for (const [i, type] of types.entries()) {
    await appendSeed(runId, i + 1, type);
  }
}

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
  await insertRun(run1, seriesId, 'queued', ['queued']);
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

function startJob(f: Fixture): SeriesPlanStartJobData {
  return { kind: SERIES_PLAN_START_JOB, runId: f.run1, traceId: 'trace_w', ...startFields(f) };
}

const resumeJob = (f: Fixture, approved = true): SeriesPlanJobData => ({
  kind: SERIES_PLAN_RESUME_JOB,
  runId: f.run1,
  seriesId: f.seriesId,
  approved,
  threadId: f.run1,
  traceId: 'trace_w',
});

const passingModel = () => new FakeSeriesPlannerModel({ failRound1: false });

/** Processes a job the way worker.ts does: pickup (`ensureRunRow` for a start job), then the handler. */
async function process(
  f: Fixture,
  job: SeriesPlanJobData,
  model: FakeSeriesPlannerModel = passingModel(),
  signal?: AbortSignal,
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
  }
  await executeSeriesPlanJob(job, {
    checkpointer: f.checkpointer,
    eventEmitter: emitter,
    seriesStore: new SeriesPlanStore(t.gatedPool),
    modelPort: model,
    workerId: 'worker_pg_r2',
    signal,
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

async function cancelActiveRun(c: pg.PoolClient, runId: string | null, reason: string) {
  if (!runId) return;
  const run = await c.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [runId]);
  const status = (run.rows[0] as { status: string } | undefined)?.status;
  if (!status || TERMINAL.includes(status)) return;
  const seq = await c.query(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM run_events WHERE run_id = $1`,
    [runId],
  );
  await c.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, $2, 'cancelled', $3::jsonb, 't_owner')`,
    [runId, (seq.rows[0] as { n: number }).n, JSON.stringify({ reason })],
  );
  await c.query(`UPDATE runs SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [runId]);
}

async function newQueuedRun(c: pg.PoolClient, seriesId: string): Promise<string> {
  const runId = `run_${randomUUID()}`;
  await c.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`, [
    runId,
    `series-plan:${seriesId}`,
  ]);
  await c.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', '{}'::jsonb, 't_owner')`,
    [runId],
  );
  return runId;
}

/** Committed effect of `reworkPlan` (beginPlanRun): decided under the series row lock. */
async function ownerRework(seriesId: string): Promise<string> {
  return withClient(async (c) => {
    const locked = await c.query(
      `SELECT plan_status, active_run_id FROM series WHERE id = $1 FOR UPDATE`,
      [seriesId],
    );
    const row = locked.rows[0] as { plan_status: string; active_run_id: string | null };
    await cancelActiveRun(c, row.active_run_id, 'Rework requested by owner');
    const run2 = await newQueuedRun(c, seriesId);
    await c.query(
      `UPDATE series SET plan_status = 'drafting', active_run_id = $2, plan_thread_id = $2,
         plan_review_run = NULL, failed_task = NULL, failed_error = NULL WHERE id = $1`,
      [seriesId, run2],
    );
    return run2;
  });
}

/**
 * Committed effect of `retryPlanTask` (beginRetry): allowed only when the locked row is `failed`
 * by a task failure (not checklist-exhausted); keeps the plan thread. Answers the new run id or
 * `CONFLICT`.
 */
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
    const run2 = await newQueuedRun(c, seriesId);
    await c.query(
      `UPDATE series SET plan_status = 'drafting', active_run_id = $2, failed_task = NULL, failed_error = NULL WHERE id = $1`,
      [seriesId, run2],
    );
    return run2;
  });
}

/** Runs an Approve committed on (design.md → Definitions → Approving, Agreement). */
const approvedRuns = new Set<string>();

/** Committed effect of `approvePlan`: approving = drafting on the same, still paused, run. */
async function ownerApprove(f: Fixture) {
  const res = await t.pool.query(
    `UPDATE series SET plan_status = 'drafting' WHERE id = $1 AND plan_status = 'proposed'
     RETURNING active_run_id`,
    [f.seriesId],
  );
  const runId = (res.rows[0] as { active_run_id: string } | undefined)?.active_run_id;
  if (runId) approvedRuns.add(runId);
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

async function episodeCount(seriesId: string): Promise<number> {
  const res = await t.pool.query(`SELECT count(*)::int AS n FROM episodes WHERE series_id = $1`, [
    seriesId,
  ]);
  return (res.rows[0] as { n: number }).n;
}

/**
 * design.md → Definitions → Agreement. `drafting` + `awaiting_approval` agrees ONLY while
 * approving: an Approve of that same run committed and its resume job has not claimed it yet (a
 * claimed run is `running`). A passed review run alone is not enough (round-3 D1).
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

/** Reads the committed state; returns a violation of the invariant, or null. */
async function invariantViolation(seriesId: string): Promise<string | null> {
  const r = await row(seriesId);
  if (!r) return null;
  const run = r.active_run_id ? await runStatus(String(r.active_run_id)) : null;
  const approving = r.active_run_id ? approvedRuns.has(String(r.active_run_id)) : false;
  const live = await liveRuns(seriesId);
  if (live.length > 1) return `two live runs: ${live.join(', ')}`;
  if (!agrees(String(r.plan_status), run, approving)) {
    return `series ${String(r.plan_status)} but its run is ${run ?? 'none'}`;
  }
  return null;
}

/**
 * Holds the job before EVERY write or locking statement it sends and reads the committed state at
 * each hold (and after the job): REQ-series-020 is "at no committed point".
 */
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

/** First statement on `runs` (an append) sent after the job's `series.plan.review` step. */
const afterReviewStepOnRuns = (f: Fixture) => (sql: string) =>
  f.seen.includes('step:series.plan.review') && /\bruns\b/i.test(sql);

class BlockingDraftModel extends FakeSeriesPlannerModel {
  entered: Promise<void>;
  private enter!: () => void;

  constructor(private readonly signal: AbortSignal) {
    super({ failRound1: false });
    this.entered = new Promise((resolve) => (this.enter = resolve));
  }

  override async draftPlan(_input: SeriesPlanDraftInput): Promise<SeriesPlan> {
    this.enter();
    return new Promise<SeriesPlan>((_resolve, reject) => {
      this.signal.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted', 'AbortError')),
      );
    });
  }
}

type FailAbandonedRun = (input: {
  seriesId: string;
  runId: string;
  jobKind: string;
  failedTask?: string;
  error: string;
}) => Promise<{ type: string } | null>;

function failAbandonedRunOf(store: SeriesPlanStore): FailAbandonedRun {
  const fn = (store as unknown as { failAbandonedRun?: FailAbandonedRun }).failAbandonedRun;
  expect(fn, 'SeriesPlanStore.failAbandonedRun (REQ-series-021 M5)').toBeTypeOf('function');
  return fn!.bind(store);
}

// ---------------------------------------------------------------------------------------------

describe('REQ-series-016 a superseded job never rejects (Postgres)', () => {
  it('[REQ-series-016.S9] the owner reworks during a model call and the cancel control then aborts it', async () => {
    const f = await drafting();
    const controller = new AbortController();
    const model = new BlockingDraftModel(controller.signal);

    const job = outcome(process(f, startJob(f), model, controller.signal));
    await model.entered;
    const run2 = await ownerRework(f.seriesId);
    const afterRework = await row(f.seriesId);
    controller.abort('Rework requested by owner');
    const result = await job;

    expect(result).toEqual({ ok: true, value: undefined });
    const types = await eventTypes(f.run1);
    expect(types.at(-1)).toBe('cancelled');
    expect(types.filter((x) => x === 'cancelled')).toHaveLength(1);
    expect(types).not.toContain('failed');
    expect(await row(f.seriesId)).toEqual(afterRework);
    expect(afterRework).toMatchObject({ plan_status: 'drafting', active_run_id: run2 });
  });

  it("[REQ-series-016.S10] the owner reworks while the job's failure write is held", async () => {
    const f = await drafting();
    const model = new FakeSeriesPlannerModel({
      failRound1: false,
      failTaskOnce: 'series.plan.review',
      failErrorMessage: 'Model timeout',
    });
    let run2 = '';
    const r = await interleave(
      t,
      () => process(f, startJob(f), model),
      async () => {
        run2 = await ownerRework(f.seriesId);
      },
      afterReviewStepOnRuns(f),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a).toEqual({ ok: true, value: undefined });
    const types = await eventTypes(f.run1);
    expect(types.filter((x) => TERMINAL.includes(x))).toHaveLength(1);
    expect(TERMINAL).toContain(types.at(-1));
    expect(await row(f.seriesId)).toMatchObject({ plan_status: 'drafting', active_run_id: run2 });
    expect(await liveRuns(f.seriesId)).toEqual([run2]);
  });
});

describe('REQ-series-020 a series and its run never disagree (Postgres)', () => {
  it('[REQ-series-020.S1] task failure and checklist exhaustion never leave the series failed with its run running', async () => {
    // Case A: a task failure.
    const a = await drafting();
    const failing = new FakeSeriesPlannerModel({
      failRound1: false,
      failTaskOnce: 'series.plan.review',
      failErrorMessage: 'Model timeout',
    });
    const runA = await stepped(a.seriesId, () => process(a, startJob(a), failing));
    expect(runA.holds).toBeGreaterThan(3);
    expect(runA.violations).toEqual([]);
    expect(await row(a.seriesId)).toMatchObject({
      plan_status: 'failed',
      failed_task: 'series.plan.review',
    });
    expect(await runStatus(a.run1)).toBe('failed');
    expect((await eventTypes(a.run1)).at(-1)).toBe('failed');

    // Case B: the checklist never passes.
    const b = await drafting();
    const exhausted = new FakeSeriesPlannerModel({ failRound1: false, alwaysFailChecklist: true });
    const runB = await stepped(b.seriesId, () => process(b, startJob(b), exhausted));
    expect(runB.violations).toEqual([]);
    expect(await row(b.seriesId)).toMatchObject({ plan_status: 'failed' });
    expect(await runStatus(b.run1)).toBe('failed');
    expect((await eventTypes(b.run1)).at(-1)).toBe('failed');
  });

  it('[REQ-series-020.S2] the pause never leaves the series proposed with its run running', async () => {
    const f = await drafting();
    const run = await stepped(f.seriesId, () => process(f, startJob(f)));

    expect(run.result.ok).toBe(true);
    expect(run.violations).toEqual([]);
    expect((await row(f.seriesId))?.plan_status).toBe('proposed');
    expect(await runStatus(f.run1)).toBe('awaiting_approval');
  });

  it('[REQ-series-020.S3] materialize and the rejected reset commit with their terminal event', async () => {
    // Case A: approved → materialize + completed.
    const a = await drafting();
    await process(a, startJob(a));
    await ownerApprove(a);
    const runA = await stepped(a.seriesId, () => process(a, resumeJob(a, true)));
    expect(runA.violations).toEqual([]);
    expect((await row(a.seriesId))?.plan_status).toBe('approved');
    expect(await episodeCount(a.seriesId)).toBeGreaterThan(0);
    expect(await runStatus(a.run1)).toBe('completed');

    // Case B: rejected at the gate → reset + cancelled.
    const b = await drafting();
    await process(b, startJob(b));
    await ownerApprove(b);
    const runB = await stepped(b.seriesId, () => process(b, resumeJob(b, false)));
    expect(runB.violations).toEqual([]);
    expect((await row(b.seriesId))?.plan_status).toBe('none');
    expect(await runStatus(b.run1)).toBe('cancelled');
  });

  it("[REQ-series-020.S4] an owner Retry while the job's failure is held never makes a second live run", async () => {
    const f = await drafting();
    const model = new FakeSeriesPlannerModel({
      failRound1: false,
      failTaskOnce: 'series.plan.review',
      failErrorMessage: 'Model timeout',
    });
    let retried: string | 'CONFLICT' = 'CONFLICT';
    let liveAfterRetry: string[] = [];
    const r = await interleave(
      t,
      () => process(f, startJob(f), model),
      async () => {
        retried = await ownerRetry(f.seriesId);
        liveAfterRetry = await liveRuns(f.seriesId);
      },
      afterReviewStepOnRuns(f),
    );

    expect(r.b.ok).toBe(true);
    expect(liveAfterRetry.length).toBeLessThanOrEqual(1);
    expect(await runStatus(f.run1)).toBe('failed');
    expect((await eventTypes(f.run1)).at(-1)).toBe('failed');
    if (retried === 'CONFLICT') {
      expect(await row(f.seriesId)).toMatchObject({ plan_status: 'failed', active_run_id: f.run1 });
    } else {
      expect(await row(f.seriesId)).toMatchObject({
        plan_status: 'drafting',
        active_run_id: retried,
      });
    }
    expect((await liveRuns(f.seriesId)).length).toBeLessThanOrEqual(1);
  });
});

describe('REQ-series-021 at-least-once delivery (Postgres)', () => {
  it('[REQ-series-021.S1] a job redelivered after its run paused or ended is a no-op', async () => {
    // Start job redelivered after the pause (P-E).
    const p = await drafting();
    await process(p, startJob(p));
    const pausedRow = await row(p.seriesId);
    const pausedEvents = await eventTypes(p.run1);
    expect(pausedRow?.plan_status).toBe('proposed');

    expect(await outcome(process(p, startJob(p)))).toEqual({ ok: true, value: undefined });
    expect(await runStatus(p.run1)).toBe('awaiting_approval');
    expect(await eventTypes(p.run1)).toEqual(pausedEvents);
    expect(await row(p.seriesId)).toEqual(pausedRow);

    // Retry job redelivered after its retry run paused.
    const r = await drafting();
    await outcome(
      process(
        r,
        startJob(r),
        new FakeSeriesPlannerModel({ failRound1: false, failTaskOnce: 'series.plan.review' }),
      ),
    );
    expect((await row(r.seriesId))?.plan_status).toBe('failed');
    const retryRun = await ownerRetry(r.seriesId);
    expect(retryRun).not.toBe('CONFLICT');
    const retryJob: SeriesPlanJobData = {
      kind: SERIES_PLAN_RETRY_JOB,
      runId: String(retryRun),
      seriesId: r.seriesId,
      failedTask: 'series.plan.review',
      threadId: r.run1,
      traceId: 'trace_w',
    };
    await process(r, retryJob);
    const retryPausedRow = await row(r.seriesId);
    const retryPausedEvents = await eventTypes(String(retryRun));
    expect(retryPausedRow?.plan_status).toBe('proposed');
    expect(await outcome(process(r, retryJob))).toEqual({ ok: true, value: undefined });
    expect(await runStatus(String(retryRun))).toBe('awaiting_approval');
    expect(await eventTypes(String(retryRun))).toEqual(retryPausedEvents);
    expect(await row(r.seriesId)).toEqual(retryPausedRow);

    // Start job of a completed run, and resume job of a failed run.
    const c = await drafting();
    await process(c, startJob(c));
    await ownerApprove(c);
    await process(c, resumeJob(c));
    const completedEvents = await eventTypes(c.run1);
    expect(completedEvents.at(-1)).toBe('completed');
    expect(await outcome(process(c, startJob(c)))).toEqual({ ok: true, value: undefined });
    expect(await eventTypes(c.run1)).toEqual(completedEvents);
    expect(await runStatus(c.run1)).toBe('completed');

    // run_1 of `r` ended `failed` (task failure); its resume job is delivered.
    const failedEvents = await eventTypes(r.run1);
    expect(await outcome(process(r, { ...resumeJob(r), runId: r.run1 }))).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await eventTypes(r.run1)).toEqual(failedEvents);
  });

  it('[REQ-series-021.S2] a second delivery while the first is running appends nothing', async () => {
    // Start job: the first delivery is held before its draft save.
    const f = await drafting();
    let secondResult: Outcome<void> = { ok: false, error: 'not processed' };
    const r = await interleave(
      t,
      () => process(f, startJob(f)),
      async () => {
        secondResult = await outcome(process(f, startJob(f)));
      },
      (sql) => f.seen.includes('step:series.plan.draft') && /^\s*update\s+series/i.test(sql),
    );
    expect(r.a.ok).toBe(true);
    expect(secondResult).toEqual({ ok: true, value: undefined });
    const types = await eventTypes(f.run1);
    expect(types.filter((x) => x === 'running')).toHaveLength(1);
    const steps = f.seen.filter((s) => s.startsWith('step:'));
    expect(new Set(steps).size).toBe(steps.length);

    // Resume job: the first delivery is held after `resumed`.
    const g = await drafting();
    await process(g, startJob(g));
    await ownerApprove(g);
    g.seen.length = 0;
    let secondResume: Outcome<void> = { ok: false, error: 'not processed' };
    const rr = await interleave(
      t,
      () => process(g, resumeJob(g)),
      async () => {
        secondResume = await outcome(process(g, resumeJob(g)));
      },
      () => g.seen.includes('resumed'),
    );
    expect(rr.a.ok).toBe(true);
    expect(secondResume).toEqual({ ok: true, value: undefined });
    const resumedTypes = await eventTypes(g.run1);
    expect(resumedTypes.filter((x) => x === 'resumed')).toHaveLength(1);
    expect(resumedTypes.filter((x) => x === 'completed')).toHaveLength(1);
    expect(g.seen.filter((s) => s === 'step:series.plan.materialize')).toHaveLength(1);
  });

  it("[REQ-series-021.S3] a stalled job's run is failed and Retry becomes possible", async () => {
    const mod = (await import('../run/worker.js')) as unknown as Record<string, unknown>;
    const options = mod.seriesPlanWorkerOptions as
      ((config: WorkerConfig) => { maxStalledCount?: number }) | undefined;
    expect(options, 'worker.ts exports seriesPlanWorkerOptions (REQ-series-021 M4)').toBeTypeOf(
      'function',
    );
    const config: WorkerConfig = {
      databaseUrl: 'postgres://unused',
      redisUrl: t.redisUrl,
      stepDelayMs: 0,
      concurrency: 1,
      lockDurationMs: 30_000,
      workerId: 'w_stall',
    };
    expect(options!(config).maxStalledCount).toBe(0);

    const failAbandonedRun = failAbandonedRunOf(new SeriesPlanStore(t.pool));
    const error = 'job stalled more than allowable limit';

    // Case A: died while running series.plan.review.
    const a = await drafting();
    await appendSeed(a.run1, 2, 'running');
    await appendSeed(a.run1, 3, 'step', { node: 'series.plan.draft' });
    await appendSeed(a.run1, 4, 'step', { node: 'series.plan.review' });
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [a.run1]);
    // Case B: picked up, not claimed.
    const b = await drafting();
    // Case C: approving, the resume job claimed the run, then died.
    const c = await drafting();
    await process(c, startJob(c));
    await ownerApprove(c);
    const cSeq = (await eventTypes(c.run1)).length;
    await appendSeed(c.run1, cSeq + 1, 'resumed', { approved: true });
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [c.run1]);

    const cases: Array<[Fixture, string, string]> = [
      [a, SERIES_PLAN_START_JOB, 'series.plan.review'],
      [b, SERIES_PLAN_START_JOB, 'series.plan.draft'],
      [c, SERIES_PLAN_RESUME_JOB, 'series.plan.materialize'],
    ];
    for (const [f, jobKind, task] of cases) {
      const event = await failAbandonedRun({ seriesId: f.seriesId, runId: f.run1, jobKind, error });
      expect(event?.type).toBe('failed');
      expect(await runStatus(f.run1)).toBe('failed');
      const last = await lastEvent(f.run1);
      expect(last?.type).toBe('failed');
      expect(last?.payload.failedTask).toBe(task);
      expect(await row(f.seriesId)).toMatchObject({
        plan_status: 'failed',
        failed_task: task,
        failed_error: `The worker stopped while running ${task}`,
      });
      expect(await liveRuns(f.seriesId)).toEqual([]);
      expect(await ownerRetry(f.seriesId)).not.toBe('CONFLICT');
    }
  });

  it('[REQ-series-021.S4] closing an abandoned run never overrides the owner or a finished run', async () => {
    const failAbandonedRun = failAbandonedRunOf(new SeriesPlanStore(t.pool));
    const error = 'job stalled more than allowable limit';

    const reworked = await drafting();
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [reworked.run1]);
    await ownerRework(reworked.seriesId);

    const completed = await drafting();
    await process(completed, startJob(completed));
    await ownerApprove(completed);
    await process(completed, resumeJob(completed));

    const paused = await drafting();
    await process(paused, startJob(paused));

    const deleted = await drafting();
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [deleted.run1]);
    await withClient(async (c) => {
      await cancelActiveRun(c, deleted.run1, 'Series deleted');
      await c.query(`DELETE FROM series WHERE id = $1`, [deleted.seriesId]);
    });

    for (const f of [reworked, completed, paused, deleted]) {
      const beforeRow = await row(f.seriesId);
      const beforeEvents = await eventTypes(f.run1);
      const beforeStatus = await runStatus(f.run1);
      const result = await failAbandonedRun({
        seriesId: f.seriesId,
        runId: f.run1,
        jobKind: SERIES_PLAN_START_JOB,
        error,
      });
      expect(result).toBeNull();
      expect(await row(f.seriesId)).toEqual(beforeRow);
      expect(await eventTypes(f.run1)).toEqual(beforeEvents);
      expect(await runStatus(f.run1)).toBe(beforeStatus);
    }
  });
});

describe('REQ-series-011 a retry of an empty plan thread runs from the start input (Postgres)', () => {
  it('[REQ-series-011.S6] a retry job on an empty plan thread runs from the start input', async () => {
    const f = await drafting();
    // The start enqueue failed: failQueuedRun closed run_1; its plan thread has no checkpoint.
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [f.run1]);
    await appendSeed(f.run1, 2, 'failed', {
      error: 'Could not queue the job: Redis down',
      failedTask: 'series.plan.draft',
    });
    await t.pool.query(
      `UPDATE series SET plan_status = 'failed', failed_task = 'series.plan.draft',
         failed_error = 'Could not queue the job: Redis down' WHERE id = $1`,
      [f.seriesId],
    );
    const run2 = await ownerRetry(f.seriesId);
    expect(run2).not.toBe('CONFLICT');

    const retryJob = {
      kind: SERIES_PLAN_RETRY_JOB,
      runId: String(run2),
      seriesId: f.seriesId,
      failedTask: 'series.plan.draft',
      threadId: f.run1,
      traceId: 'trace_w',
      startInput: startFields(f),
    } as SeriesPlanJobData;

    expect(await outcome(process(f, retryJob))).toEqual({ ok: true, value: undefined });
    expect(f.seen).toContain('step:series.plan.draft');
    const after = await row(f.seriesId);
    expect(after).toMatchObject({ plan_status: 'proposed', active_run_id: run2 });
    expect(after?.plan).not.toBeNull();
    expect((after?.plan_review_run as { passed?: boolean } | null)?.passed).toBe(true);
    expect(await runStatus(String(run2))).toBe('awaiting_approval');
  });
});
