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
  type Outcome,
  type WorkerTestDatabase,
} from '../testing/pg-test-db.js';

// ROOT-FIX round 4 worker scenario (specs/changes/series, docs/spec-standard.md §3): the
// round-3 verify report's D4 (P-G4): every failure of an approved run's resume job records
// series.plan.materialize, and the Retry resumes with the owner's Approve without relying on a
// resume value LangGraph kept. Postgres, real handler and store; the owner's action is its
// committed effect (design.md → Definitions → Committed effect).

let t: WorkerTestDatabase;
let events: RunEventStore;
const CHANNEL = 'ch_worker_r4';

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
  return { kind: SERIES_PLAN_START_JOB, runId: f.run1, traceId: 'trace_w4', ...startFields(f) };
}

const resumeJob = (f: Fixture): SeriesPlanJobData => ({
  kind: SERIES_PLAN_RESUME_JOB,
  runId: f.run1,
  seriesId: f.seriesId,
  approved: true,
  threadId: f.run1,
  traceId: 'trace_w4',
});

function retryJob(f: Fixture, runId: string, failedTask: string): SeriesPlanJobData {
  return {
    kind: SERIES_PLAN_RETRY_JOB,
    runId,
    seriesId: f.seriesId,
    failedTask,
    threadId: f.run1,
    traceId: 'trace_w4',
    startInput: startFields(f),
  } as SeriesPlanJobData;
}

const passingModel = () => new FakeSeriesPlannerModel({ failRound1: false });

/** Processes a job the way worker.ts does: pickup (`ensureRunRow` for a start job), then the handler. */
async function process(
  f: Fixture,
  job: SeriesPlanJobData,
  opts: {
    model?: FakeSeriesPlannerModel;
    store?: SeriesPlanStore;
    checkpointer?: MemorySaver;
  } = {},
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
    checkpointer: opts.checkpointer ?? f.checkpointer,
    eventEmitter: emitter,
    seriesStore: opts.store ?? new SeriesPlanStore(t.gatedPool),
    modelPort: opts.model ?? passingModel(),
    workerId: 'worker_pg_r4',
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

/**
 * A copy of the plan thread: the failed resume attempt writes its resume value (LangGraph pending
 * writes) into the copy only, so the retry job sees the thread at the interrupt with no pending
 * resume value (REQ-series-021 M13, N9). Optionally its checkpoint read throws once (case B).
 */
function copyOfThread(f: Fixture, failFirstRead = false): MemorySaver {
  const copy = new MemorySaver();
  copy.storage = structuredClone(f.checkpointer.storage);
  copy.writes = structuredClone(f.checkpointer.writes);
  if (failFirstRead) {
    let thrown = false;
    const read = copy.getTuple.bind(copy);
    copy.getTuple = async (config) => {
      if (!thrown) {
        thrown = true;
        throw new Error('connection reset');
      }
      return read(config);
    };
  }
  return copy;
}

/** A store whose markProposed throws once (approval_gate re-running on resume, case A). */
class FlakyProposedStore extends SeriesPlanStore {
  private thrown = false;
  override async markProposed(input: Parameters<SeriesPlanStore['markProposed']>[0]) {
    if (!this.thrown) {
      this.thrown = true;
      throw new Error('connection reset');
    }
    return super.markProposed(input);
  }
}

const store = () => new SeriesPlanStore(t.pool);

async function nextSeq(runId: string): Promise<number> {
  return (await eventTypes(runId)).length + 1;
}

// ---------------------------------------------------------------------------------------------

describe('REQ-series-021 an approved run always fails on materialize (Postgres)', () => {
  it("[REQ-series-021.S9] every failure of an approved run's resume job records materialize, and Retry resumes with the Approve", async () => {
    const cases: Array<[string, Fixture]> = [];

    // Case A: markProposed throws once while approval_gate re-runs on resume.
    const a = await drafting();
    await process(a, startJob(a));
    await ownerApprove(a);
    const aResume = await outcome(
      process(a, resumeJob(a), {
        store: new FlakyProposedStore(t.gatedPool),
        checkpointer: copyOfThread(a),
      }),
    );
    expect(aResume, 'case A: the resume job resolves').toEqual({ ok: true, value: undefined });
    cases.push(['A', a]);

    // Case B: the plan thread's checkpoint read throws once after the claim.
    const b = await drafting();
    await process(b, startJob(b));
    await ownerApprove(b);
    const bResume = await outcome(
      process(b, resumeJob(b), { checkpointer: copyOfThread(b, true) }),
    );
    expect(bResume, 'case B: the resume job resolves').toEqual({ ok: true, value: undefined });
    cases.push(['B', b]);

    // Case C: markFailed with a handler fallback task, after the resume job's claim.
    const c = await drafting();
    await process(c, startJob(c));
    await ownerApprove(c);
    await appendSeed(c.run1, await nextSeq(c.run1), 'resumed', { approved: true });
    await t.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [c.run1]);
    await store().markFailed({
      seriesId: c.seriesId,
      runId: c.run1,
      traceId: 'trace_w4',
      failedTask: 'series.plan.draft',
      failedError: 'connection reset',
    });
    cases.push(['C', c]);

    for (const [name, f] of cases) {
      expect(await runStatus(f.run1), `case ${name}: run_1 failed`).toBe('failed');
      const last = await lastEvent(f.run1);
      expect(last?.type, `case ${name}: run_1 ends failed`).toBe('failed');
      expect(last?.payload.failedTask, `case ${name}: the failed event names materialize`).toBe(
        'series.plan.materialize',
      );
      expect(await row(f.seriesId), `case ${name}: failed on materialize`).toMatchObject({
        plan_status: 'failed',
        failed_task: 'series.plan.materialize',
      });

      const run2 = await ownerRetry(f.seriesId);
      expect(run2, `case ${name}: Retry accepted`).not.toBe('CONFLICT');
      const failedTask = String(last?.payload.failedTask);
      const run = await stepped(f.seriesId, () =>
        process(f, retryJob(f, String(run2), failedTask)),
      );

      expect(run.result, `case ${name}: the retry job resolves`).toEqual({
        ok: true,
        value: undefined,
      });
      expect(run.violations, `case ${name}: series and run always agree`).toEqual([]);
      const types = await eventTypes(String(run2));
      expect(types, `case ${name}: never asks for approval again`).not.toContain(
        'awaiting_approval',
      );
      expect(types, `case ${name}: run_2 events`).toEqual([
        'queued',
        'running',
        'step',
        'completed',
      ]);
      expect(await stepNodes(String(run2))).toEqual(['series.plan.materialize']);
      expect(await row(f.seriesId), `case ${name}: approved`).toMatchObject({
        plan_status: 'approved',
        active_run_id: run2,
      });
      expect(await plannedEpisodes(f.seriesId), `case ${name}: 3 planned episodes`).toBe(3);
      expect(await liveRuns(f.seriesId)).toEqual([]);
    }
  });
});
