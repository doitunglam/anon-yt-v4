import {
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  type PlaybookMoveJobData,
  type PlaybookMoveRetryJobData,
  type PlaybookMoveStartJobData,
} from '@aio/agent-events';
import {
  FakeMoveBuilderModel,
  MOVE_DEFAULT_CHECKLIST,
  MemorySaver,
  createPostgresCheckpointer,
  type MoveBuilderModelPort,
} from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunEventStore } from './run/event-store.js';
import { executePlaybookMoveJob } from './playbook-move-handler.js';
import { PlaybookMoveStore } from './playbook-move-store.js';
import {
  createWorkerTestDatabase,
  interleave,
  type WorkerTestDatabase,
} from './testing/pg-test-db.js';

// ROOT-FIX playbook round 2 red tests for worker/store defects:
// - D3: finalize retry resumes stored approval on the real paused checkpoint thread and never
//       restarts from draft; retry on an empty checkpoint starts from the stored start input.
// - D4: any refused write or RunSupersededError stops the job immediately; no further node runs.
// - D5: PlaybookMoveStore version update and event append commit together or roll back together.
// - D6: failAbandonedRun on an approving run stalled after emit('resumed') records
//       failedTask = 'playbook.move.finalize'.
// - D8: redelivered PLAYBOOK_MOVE_RESUME_JOB on an already-running run is a no-op that appends nothing.

let t: WorkerTestDatabase;
let events: RunEventStore;
let ownerEvents: RunEventStore;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  events = new RunEventStore(t.gatedPool, t.redisUrl);
  ownerEvents = new RunEventStore(t.pool, t.redisUrl);
}, 60_000);

afterAll(async () => {
  await events?.close();
  await ownerEvents?.close();
  await t?.close();
});

const BASE_SPEC = {
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude' as const],
  useWhen: 'One figure carries the beat.',
  avoidWhen: 'Comparing multiple figures.',
  carries: 'graphic' as const,
  family: 'document' as const,
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default', 'compact'],
  beats: [
    { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.5 },
  ],
};

interface MoveFixture {
  moveId: string;
  versionId: string;
  key: string;
  runId: string;
}

function buildStartInput(f: MoveFixture) {
  return {
    moveId: f.moveId,
    versionId: f.versionId,
    key: f.key,
    name: 'Number Lands',
    versionNumber: 1,
    mode: 'create' as const,
    initialSpec: BASE_SPEC,
    ownerNotes: undefined,
    checklist: [...MOVE_DEFAULT_CHECKLIST],
    maxRounds: 3,
  };
}

async function seedBuildingVersion(
  initialRunStatus: 'queued' | 'running' = 'queued',
  includeStartInput = false,
): Promise<MoveFixture> {
  const moveId = `move_${randomUUID()}`;
  const versionId = `mv_${randomUUID()}`;
  const key = `move-${randomUUID().slice(0, 8)}`;
  const runId = `run_${randomUUID()}`;
  const fixture: MoveFixture = { moveId, versionId, key, runId };

  await t.pool.query(`INSERT INTO playbook_moves (id, key, name) VALUES ($1, $2, 'Number Lands')`, [
    moveId,
    key,
  ]);
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)`, [
    runId,
    initialRunStatus,
    `playbook-move:${key}:v1`,
  ]);
  const queuedPayload = includeStartInput ? { startInput: buildStartInput(fixture) } : {};
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, 1, 'queued', $2::jsonb, 'trace_seed')`,
    [runId, JSON.stringify(queuedPayload)],
  );
  if (initialRunStatus === 'running') {
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'running', '{}'::jsonb, 'trace_seed')`,
      [runId],
    );
  }
  await t.pool.query(
    `INSERT INTO playbook_move_versions
      (id, move_id, version_number, status, build_status, intent, evidence_types, use_when, avoid_when, carries, family, slots, variants, beats, active_run_id)
     VALUES ($1, $2, 1, 'proposed', 'building', $3, $4::jsonb, $5, $6, 'graphic', 'document', $7::jsonb, $8::jsonb, $9::jsonb, $10)`,
    [
      versionId,
      moveId,
      BASE_SPEC.intent,
      JSON.stringify(BASE_SPEC.evidenceTypes),
      BASE_SPEC.useWhen,
      BASE_SPEC.avoidWhen,
      JSON.stringify(BASE_SPEC.slots),
      JSON.stringify(BASE_SPEC.variants),
      JSON.stringify(BASE_SPEC.beats),
      runId,
    ],
  );
  return fixture;
}

function startPayload(f: MoveFixture): PlaybookMoveStartJobData {
  return {
    kind: PLAYBOOK_MOVE_START_JOB,
    runId: f.runId,
    moveId: f.moveId,
    versionId: f.versionId,
    key: f.key,
    name: 'Number Lands',
    versionNumber: 1,
    mode: 'create',
    initialSpec: BASE_SPEC,
    checklist: [...MOVE_DEFAULT_CHECKLIST],
    maxRounds: 3,
    traceId: 'trace_seed',
  };
}

async function commitOwnerReject(versionId: string, runId: string, reason = 'Owner rejected') {
  const client = await t.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE playbook_move_versions
       SET status = 'rejected', build_status = 'idle', failed_task = NULL, failed_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [versionId],
    );
    const runRes = await client.query<{ status: string }>(
      `SELECT status FROM runs WHERE id = $1 FOR UPDATE`,
      [runId],
    );
    const status = runRes.rows[0]?.status;
    if (status && !['completed', 'failed', 'cancelled'].includes(status)) {
      const seqRes = await client.query<{ next_seq: number }>(
        `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM run_events WHERE run_id = $1`,
        [runId],
      );
      await client.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
         VALUES ($1, $2, 'cancelled', $3::jsonb, 'trace_seed', NOW())`,
        [runId, seqRes.rows[0]?.next_seq ?? 1, JSON.stringify({ reason })],
      );
      await client.query(`UPDATE runs SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [
        runId,
      ]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function readVersion(versionId: string) {
  const res = await t.pool.query<{
    id: string;
    status: string;
    build_status: string;
    failed_task: string | null;
    failed_error: string | null;
    active_run_id: string | null;
  }>(
    `SELECT id, status, build_status, failed_task, failed_error, active_run_id
     FROM playbook_move_versions WHERE id = $1`,
    [versionId],
  );
  return res.rows[0] ?? null;
}

async function readRun(runId: string) {
  const runRes = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [
    runId,
  ]);
  const evRes = await t.pool.query<{ seq: number; type: string; payload: Record<string, unknown> }>(
    `SELECT seq, type, payload FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
    [runId],
  );
  return {
    status: runRes.rows[0]?.status ?? null,
    events: evRes.rows,
  };
}

function runJob(
  jobData: PlaybookMoveJobData,
  options: {
    checkpointer?: BaseCheckpointSaver;
    modelPort?: MoveBuilderModelPort;
    signal?: AbortSignal;
    useUngated?: boolean;
  } = {},
) {
  const pool = options.useUngated ? t.pool : t.gatedPool;
  const emitter = options.useUngated ? ownerEvents : events;
  return executePlaybookMoveJob(jobData, {
    checkpointer: options.checkpointer ?? new MemorySaver(),
    eventEmitter: emitter,
    moveStore: new PlaybookMoveStore(pool),
    modelPort: options.modelPort ?? new FakeMoveBuilderModel({ failRound1: false }),
    workerId: 'worker_pg_r2',
    signal: options.signal,
  });
}

describe('Playbook worker round-2 root-fix red tests (D3, D4, D5, D6, D8)', () => {
  it('[REQ-playbook-020.S2] (D3) finalize retry on a real paused PostgresSaver checkpoint thread resumes stored approval and never restarts from draft (Postgres)', async () => {
    const f = await seedBuildingVersion('queued', true);
    const dbUrl = t.pool.options.connectionString;
    if (!dbUrl) throw new Error('Test pool missing connectionString');

    const cp = createPostgresCheckpointer(dbUrl, 'langgraph');
    await cp.setup();
    try {
      // 1. Run start job to awaiting_approval on real PostgresSaver (thread_id = f.runId)
      const model1 = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(startPayload(f), {
        checkpointer: cp.checkpointer,
        modelPort: model1,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readRun(f.runId)).status).toBe('awaiting_approval');

      // 2. Simulate finalize failing on f.runId and retryMoveBuild creating a NEW queued run
      //    on the same checkpoint thread (threadId = f.runId)
      await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [f.runId]);
      const retryRunId = `run_${randomUUID()}`;
      await t.pool.query(
        `INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`,
        [retryRunId, `playbook-move:${f.key}:v1`],
      );
      await t.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, 1, 'queued', $2::jsonb, 'trace_seed')`,
        [retryRunId, JSON.stringify({ startInput: buildStartInput(f) })],
      );
      await t.pool.query(
        `UPDATE playbook_move_versions
         SET active_run_id = $2, build_status = 'building', failed_task = NULL, failed_error = NULL, retry_count = 1
         WHERE id = $1`,
        [f.versionId, retryRunId],
      );

      // 3. Process PLAYBOOK_MOVE_RETRY_JOB targeting threadId = f.runId under retryRunId
      const model2 = new FakeMoveBuilderModel({ failRound1: false });
      const retryJob = {
        kind: PLAYBOOK_MOVE_RETRY_JOB,
        runId: retryRunId,
        threadId: f.runId,
        moveId: f.moveId,
        versionId: f.versionId,
        failedTask: 'playbook.move.finalize',
        retryCount: 1,
        startInput: buildStartInput(f),
        traceId: 'trace_seed',
      } as PlaybookMoveRetryJobData;

      await runJob(retryJob, {
        checkpointer: cp.checkpointer,
        modelPort: model2,
        useUngated: true,
      });

      // Must resume directly into finalize: zero draft/review calls, approved + completed
      expect(model2.draftCalls).toBe(0);
      expect(model2.reviewCalls).toBe(0);
      const v = await readVersion(f.versionId);
      expect(v?.status).toBe('approved');
      expect(v?.build_status).toBe('ready');
      const retryRun = await readRun(retryRunId);
      expect(retryRun.status).toBe('completed');
      expect(retryRun.events.some((e) => e.type === 'awaiting_approval')).toBe(false);
    } finally {
      await cp.close();
    }
  });

  it('[REQ-playbook-011.S2] (D3) retry on an empty checkpoint thread starts from the stored start input instead of failing with EmptyInputError (Postgres)', async () => {
    const f = await seedBuildingVersion('queued', true);
    const dbUrl = t.pool.options.connectionString;
    if (!dbUrl) throw new Error('Test pool missing connectionString');

    const cp = createPostgresCheckpointer(dbUrl, 'langgraph');
    await cp.setup();
    try {
      // No checkpoint exists for f.runId (e.g. enqueue failed before first checkpoint, then owner clicked Retry)
      const retryJob = {
        kind: PLAYBOOK_MOVE_RETRY_JOB,
        runId: f.runId,
        threadId: f.runId,
        moveId: f.moveId,
        versionId: f.versionId,
        failedTask: 'playbook.move.draft',
        retryCount: 1,
        startInput: buildStartInput(f),
        traceId: 'trace_seed',
      } as PlaybookMoveRetryJobData;

      await runJob(retryJob, { checkpointer: cp.checkpointer, useUngated: true });

      const v = await readVersion(f.versionId);
      expect(v?.build_status).toBe('ready');
      expect((await readRun(f.runId)).status).toBe('awaiting_approval');
    } finally {
      await cp.close();
    }
  });

  it('[REQ-playbook-016.S1] (D4) refused saveDraft write or RunSupersededError on step event stops the job immediately so no further node runs (Postgres)', async () => {
    // Case 1: owner rejects while saveDraft is held -> saveDraft updates 0 rows -> review node MUST NOT run
    const f1 = await seedBuildingVersion('queued');
    const model1 = new FakeMoveBuilderModel({ failRound1: false });

    const { a: res1 } = await interleave(
      t,
      () => runJob(startPayload(f1), { modelPort: model1 }),
      () => commitOwnerReject(f1.versionId, f1.runId),
      (sql) => /UPDATE\s+playbook_move_versions/i.test(sql) && /sample\s*=/i.test(sql),
    );

    expect(res1.ok).toBe(true);
    expect(model1.reviewCalls).toBe(0);
    expect((await readVersion(f1.versionId))?.status).toBe('rejected');
    expect((await readRun(f1.runId)).status).toBe('cancelled');

    // Case 2: owner rejects right after saveDraft succeeds, before review's onTaskStart step emit
    //         -> emit('step') throws RunSupersededError -> review node MUST NOT run
    const f2 = await seedBuildingVersion('queued');
    const baseModel = new FakeMoveBuilderModel({ failRound1: false });
    let reviewCalls2 = 0;
    const model2: MoveBuilderModelPort = {
      draftMove: (input) => baseModel.draftMove(input),
      reviewMove: (input) => {
        reviewCalls2 += 1;
        return baseModel.reviewMove(input);
      },
      reviseMove: (input) => baseModel.reviseMove(input),
    };

    let sawSaveDraft = false;
    const { a: res2 } = await interleave(
      t,
      () => runJob(startPayload(f2), { modelPort: model2 }),
      () => commitOwnerReject(f2.versionId, f2.runId),
      (sql) => {
        if (/UPDATE\s+playbook_move_versions/i.test(sql) && /sample\s*=/i.test(sql)) {
          sawSaveDraft = true;
          return false;
        }
        return sawSaveDraft && /SELECT\b[\s\S]*\bFROM\s+runs\b[\s\S]*\bFOR\s+UPDATE/i.test(sql);
      },
    );

    expect(res2.ok).toBe(true);
    expect(reviewCalls2).toBe(0);
    expect((await readVersion(f2.versionId))?.status).toBe('rejected');
    expect((await readRun(f2.runId)).status).toBe('cancelled');
  });

  it('[REQ-playbook-018.S1] (D5) PlaybookMoveStore version update and event append commit together or roll back together (Postgres)', async () => {
    const store = new PlaybookMoveStore(t.pool);

    // Case 1: markFailed while run is queued must never leave version=failed + run=queued
    const f1 = await seedBuildingVersion('queued');
    const failRes = await store.markFailed({
      versionId: f1.versionId,
      failedTask: 'playbook.move.draft',
      failedError: 'Early error',
      runId: f1.runId,
      traceId: 'trace_seed',
    });
    const v1 = await readVersion(f1.versionId);
    const r1 = await readRun(f1.runId);
    if (v1?.build_status === 'failed') {
      expect(r1.status).toBe('failed');
      expect(failRes.wrote).toBe(true);
    } else {
      expect(v1?.build_status).toBe('building');
      expect(r1.status).toBe('queued');
      expect(failRes.wrote).toBe(false);
    }

    // Case 2: markReadyForApproval when run is still queued (appendRunEvent returns null)
    //         must roll back the version update so version stays building (never ready + queued)
    const f2 = await seedBuildingVersion('queued');
    const readyRes = await store.markReadyForApproval({
      versionId: f2.versionId,
      draft: {
        ...BASE_SPEC,
        sample: {
          narrationText: 'Revenue reached $4.2B last year.',
          variant: 'default',
          fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: [] }],
          anchors: [{ beat: 'land', wordIndex: 2 }],
        },
      },
      reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
      runId: f2.runId,
      traceId: 'trace_seed',
    });
    expect(readyRes.wrote).toBe(false);
    expect((await readVersion(f2.versionId))?.build_status).toBe('building');
    expect((await readRun(f2.runId)).status).toBe('queued');
  });

  it('[REQ-playbook-020.S4] (D6) failAbandonedRun on an approving run stalled after emit(resumed) records playbook.move.finalize (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const cp = new MemorySaver();
    await runJob(startPayload(f), { checkpointer: cp, useUngated: true });

    // Owner approves -> build_status = building; resume worker emits 'resumed' (runs.status = 'running') then stalls
    await t.pool.query(`UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`, [
      f.versionId,
    ]);
    await ownerEvents.emit({
      type: 'resumed',
      runId: f.runId,
      traceId: 'trace_seed',
      approved: true,
    });
    expect((await readRun(f.runId)).status).toBe('running');

    const store = new PlaybookMoveStore(t.pool);
    await store.failAbandonedRun({
      versionId: f.versionId,
      runId: f.runId,
      reason: 'job stalled more than allowable limit',
    });

    const v = await readVersion(f.versionId);
    expect(v?.build_status).toBe('failed');
    expect(v?.failed_task).toBe('playbook.move.finalize');
    expect((await readRun(f.runId)).status).toBe('failed');
  });

  it('[REQ-playbook-020.S5] (D8) redelivered resume job on an already-running run is a no-op that appends nothing (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const cp = new MemorySaver();
    await runJob(startPayload(f), { checkpointer: cp, useUngated: true });

    await t.pool.query(`UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`, [
      f.versionId,
    ]);
    // First resume delivery claimed the run -> runs.status is now 'running'
    await ownerEvents.emit({
      type: 'resumed',
      runId: f.runId,
      traceId: 'trace_seed',
      approved: true,
    });
    const before = await readRun(f.runId);
    expect(before.status).toBe('running');

    // Redelivered PLAYBOOK_MOVE_RESUME_JOB arrives while first delivery is running
    await expect(
      runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          traceId: 'trace_seed',
        },
        { checkpointer: cp, useUngated: true },
      ),
    ).resolves.toBeUndefined();

    const after = await readRun(f.runId);
    expect(after.events.filter((e) => e.type === 'resumed')).toHaveLength(1);
    expect(after.events).toHaveLength(before.events.length);
    expect((await readVersion(f.versionId))?.status).toBe('proposed');
  });
});
