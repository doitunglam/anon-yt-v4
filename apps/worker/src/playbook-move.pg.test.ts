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
  await t.pool.query(
    `INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)`,
    [runId, initialRunStatus, `playbook-move:${key}:v1`],
  );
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
      (id, move_id, version_number, status, build_status, intent, evidence_types, use_when, avoid_when, carries, family, slots, variants, beats, active_run_id, thread_id)
     VALUES ($1, $2, 1, 'proposed', 'building', $3, $4::jsonb, $5, $6, 'graphic', 'document', $7::jsonb, $8::jsonb, $9::jsonb, $10, $10)`,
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
  return { moveId, versionId, key, runId };
}

function startPayload(f: MoveFixture, runId = f.runId): PlaybookMoveStartJobData {
  return {
    kind: PLAYBOOK_MOVE_START_JOB,
    runId,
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

async function seedFreshBuildRun(versionId: string): Promise<string> {
  const nextRunId = `run_${randomUUID()}`;
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', 'fresh-build')`, [
    nextRunId,
  ]);
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed')`,
    [nextRunId],
  );
  await t.pool.query(
    `UPDATE playbook_move_versions
     SET build_status = 'building', active_run_id = $2, thread_id = $2, failed_task = NULL, failed_error = NULL
     WHERE id = $1`,
    [versionId, nextRunId],
  );
  return nextRunId;
}

async function seedRetryRun(versionId: string, retryCount: number): Promise<string> {
  const nextRunId = `run_${randomUUID()}`;
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', 'retry')`, [
    nextRunId,
  ]);
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed')`,
    [nextRunId],
  );
  await t.pool.query(
    `UPDATE playbook_move_versions
     SET build_status = 'building', active_run_id = $2, failed_task = NULL, failed_error = NULL, retry_count = $3
     WHERE id = $1`,
    [versionId, nextRunId, retryCount],
  );
  return nextRunId;
}

/** Committed effect of an owner's rejectVersion (REQ-playbook-017 M2): reject version + cancel run in one tx. */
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
    intent: string;
    failed_task: string | null;
    failed_error: string | null;
    active_run_id: string | null;
    thread_id: string | null;
  }>(
    `SELECT id, status, build_status, intent, failed_task, failed_error, active_run_id, thread_id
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
    workerId: 'worker_pg_test',
    signal: options.signal,
  });
}

describe('Playbook worker Postgres concurrency, durability, and invariants', () => {
  it('[REQ-playbook-016.S1] owner rejects while worker saveDraft is held: rejected stays rejected (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const originalIntent = BASE_SPEC.intent;

    const { a } = await interleave(
      t,
      () => runJob(startPayload(f)),
      () => commitOwnerReject(f.versionId, f.runId),
      (sql) => /UPDATE\s+playbook_move_versions/i.test(sql) && /sample\s*=/i.test(sql),
    );

    expect(a.ok).toBe(true);
    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');
    expect(v?.intent).toBe(originalIntent);
    expect(v?.failed_task).toBeNull();

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
    expect(run.events.some((e) => e.type === 'failed')).toBe(false);
  });

  it('[REQ-playbook-016.S2] owner rejects while worker markReadyForApproval is held: never overwritten to proposed/ready (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');

    const { a } = await interleave(
      t,
      () => runJob(startPayload(f)),
      () => commitOwnerReject(f.versionId, f.runId),
      (sql) => /UPDATE\s+playbook_move_versions/i.test(sql) && /build_status\s*=\s*'ready'/i.test(sql),
    );

    expect(a.ok).toBe(true);
    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
    expect(run.events.some((e) => e.type === 'awaiting_approval')).toBe(false);
    expect(run.events.some((e) => e.type === 'failed')).toBe(false);
  });

  it('[REQ-playbook-016.S3] owner rejects while worker markApproved (finalize) is held during approving: never overwritten to approved (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const checkpointer = new MemorySaver();

    // First run to awaiting_approval
    await runJob(startPayload(f), { checkpointer, useUngated: true });
    // Simulate approveVersion entering approving (proposed + building)
    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`,
      [f.versionId],
    );

    const { a } = await interleave(
      t,
      () =>
        runJob(
          {
            kind: PLAYBOOK_MOVE_RESUME_JOB,
            runId: f.runId,
            moveId: f.moveId,
            versionId: f.versionId,
            approved: true,
            note: 'Approve',
            traceId: 'trace_seed',
          },
          { checkpointer },
        ),
      () => commitOwnerReject(f.versionId, f.runId),
      (sql) => /UPDATE\s+playbook_move_versions/i.test(sql) && /status\s*=\s*'approved'/i.test(sql),
    );

    expect(a.ok).toBe(true);
    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
    expect(run.events.some((e) => e.type === 'completed')).toBe(false);
  });

  it('[REQ-playbook-016.S4] owner rejects while worker markFailed is held: stays rejected with no failed event (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const failingModel = new FakeMoveBuilderModel({
      failRound1: false,
      failTaskOnce: 'playbook.move.review',
      failErrorMessage: 'Model timeout',
    });

    const { a } = await interleave(
      t,
      () => runJob(startPayload(f), { modelPort: failingModel }),
      () => commitOwnerReject(f.versionId, f.runId),
      (sql) => /UPDATE\s+playbook_move_versions/i.test(sql) && /build_status\s*=\s*'failed'/i.test(sql),
    );

    expect(a.ok).toBe(true);
    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');
    expect(v?.failed_task).toBeNull();

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
    expect(run.events.some((e) => e.type === 'failed')).toBe(false);
  });

  it('[REQ-playbook-016.S5] owner rejects during model call and cancel control aborts it: resolves quietly with single cancelled event (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const abortController = new AbortController();
    const baseModel = new FakeMoveBuilderModel({ failRound1: false });

    const abortingModel: MoveBuilderModelPort = {
      draftMove: async () => {
        await commitOwnerReject(f.versionId, f.runId, 'Rejected mid-draft');
        abortController.abort(new DOMException('Cancelled', 'AbortError'));
        throw new DOMException('Aborted', 'AbortError');
      },
      reviewMove: (input) => baseModel.reviewMove(input),
      reviseMove: (input) => baseModel.reviseMove(input),
    };

    await expect(
      runJob(startPayload(f), { modelPort: abortingModel, signal: abortController.signal }),
    ).resolves.toBeUndefined();

    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events.filter((e) => e.type === 'cancelled')).toHaveLength(1);
    expect(run.events.some((e) => e.type === 'failed')).toBe(false);
  });

  it('[REQ-playbook-016.S6] job picked up for an already-cancelled run does nothing (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    await commitOwnerReject(f.versionId, f.runId, 'Rejected before pickup');

    const model = new FakeMoveBuilderModel({ failRound1: false });
    await expect(runJob(startPayload(f), { modelPort: model })).resolves.toBeUndefined();

    expect(model.draftCalls).toBe(0);
    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
  });

  it('[REQ-playbook-016.S7] late retry job never puts a rejected version back into building (Postgres)', async () => {
    const f = await seedBuildingVersion('running');
    await commitOwnerReject(f.versionId, f.runId, 'Rejected after failure');

    await expect(
      runJob({
        kind: PLAYBOOK_MOVE_RETRY_JOB,
        runId: f.runId,
        moveId: f.moveId,
        versionId: f.versionId,
        failedTask: 'playbook.move.review',
        retryCount: 1,
        traceId: 'trace_seed',
      }),
    ).resolves.toBeUndefined();

    const v = await readVersion(f.versionId);
    expect(v?.status).toBe('rejected');
    expect(v?.build_status).toBe('idle');

    const run = await readRun(f.runId);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
  });

  it('[REQ-playbook-016.S8] move deleted while worker markReadyForApproval is held stops quietly (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');

    const { a } = await interleave(
      t,
      () => runJob(startPayload(f)),
      async () => {
        await t.pool.query(`DELETE FROM playbook_moves WHERE id = $1`, [f.moveId]);
      },
      (sql) => /UPDATE\s+playbook_move_versions/i.test(sql) && /build_status\s*=\s*'ready'/i.test(sql),
    );

    expect(a.ok).toBe(true);
    expect(await readVersion(f.versionId)).toBeNull();
    const run = await readRun(f.runId);
    expect(run.events.some((e) => e.type === 'awaiting_approval')).toBe(false);
    expect(run.events.some((e) => e.type === 'failed')).toBe(false);
  });

  it('[REQ-playbook-009.S3] resume job failure before finalize starts records failedTask as playbook.move.finalize (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    await t.pool.query(`UPDATE runs SET status = 'awaiting_approval' WHERE id = $1`, [f.runId]);
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'awaiting_approval', '{}'::jsonb, 'trace_seed')`,
      [f.runId],
    );

    const brokenCheckpointer = {
      getTuple: async () => {
        throw new Error('Checkpointer read error');
      },
      list: async function* () {},
      put: async () => ({ configurable: {} }),
      putWrites: async () => {},
    } as unknown as BaseCheckpointSaver;

    await runJob(
      {
        kind: PLAYBOOK_MOVE_RESUME_JOB,
        runId: f.runId,
        moveId: f.moveId,
        versionId: f.versionId,
        approved: true,
        note: 'Ship it',
        traceId: 'trace_seed',
      },
      { checkpointer: brokenCheckpointer, useUngated: true },
    );

    const v = await readVersion(f.versionId);
    expect(v?.build_status).toBe('failed');
    expect(v?.failed_task).toBe('playbook.move.finalize');

    const run = await readRun(f.runId);
    expect(run.status).toBe('failed');
    const failedEvent = run.events.find((e) => e.type === 'failed');
    expect(failedEvent?.payload.failedTask).toBe('playbook.move.finalize');
  });

  it('[REQ-playbook-012.S1] paused move version resumes and locks as approved after worker restart against PostgresSaver (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const dbUrl = t.pool.options.connectionString;
    if (!dbUrl) throw new Error('Test pool missing connectionString');

    // Worker instance 1: real PostgresSaver, pauses at approval_gate, then shuts down completely
    const cp1 = createPostgresCheckpointer(dbUrl, 'langgraph');
    await cp1.setup();
    try {
      await runJob(startPayload(f), { checkpointer: cp1.checkpointer, useUngated: true });
    } finally {
      await cp1.close();
    }

    const pausedVersion = await readVersion(f.versionId);
    expect(pausedVersion?.status).toBe('proposed');
    expect(pausedVersion?.build_status).toBe('ready');
    expect((await readRun(f.runId)).status).toBe('awaiting_approval');

    // Simulate owner calling approveVersion (approving intermediate state)
    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`,
      [f.versionId],
    );

    // Worker instance 2: brand-new PostgresSaver on a fresh pool resumes thread_id from Postgres
    const cp2 = createPostgresCheckpointer(dbUrl, 'langgraph');
    try {
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          note: 'Approved after real restart',
          traceId: 'trace_seed',
        },
        { checkpointer: cp2.checkpointer, useUngated: true },
      );
    } finally {
      await cp2.close();
    }

    const approvedVersion = await readVersion(f.versionId);
    expect(approvedVersion?.status).toBe('approved');
    expect(approvedVersion?.build_status).toBe('ready');
    expect((await readRun(f.runId)).status).toBe('completed');
  });

  it('[REQ-playbook-012.S4] redelivered resume job on an already-completed run is a no-op (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const checkpointer = new MemorySaver();

    await runJob(startPayload(f), { checkpointer, useUngated: true });
    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`,
      [f.versionId],
    );
    await runJob(
      {
        kind: PLAYBOOK_MOVE_RESUME_JOB,
        runId: f.runId,
        moveId: f.moveId,
        versionId: f.versionId,
        approved: true,
        traceId: 'trace_seed',
      },
      { checkpointer, useUngated: true },
    );

    const before = await readRun(f.runId);
    expect(before.status).toBe('completed');

    // Redeliver the exact same resume job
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
        { checkpointer, useUngated: true },
      ),
    ).resolves.toBeUndefined();

    const after = await readRun(f.runId);
    expect(after.status).toBe('completed');
    expect(after.events).toHaveLength(before.events.length);
    expect((await readVersion(f.versionId))?.status).toBe('approved');
  });

  it('[REQ-playbook-018.S1] job pause, finalize, and failure commit version and run together so they agree (Postgres)', async () => {
    // 1. Pause + finalize
    const f1 = await seedBuildingVersion('queued');
    const cp = new MemorySaver();
    await runJob(startPayload(f1), { checkpointer: cp, useUngated: true });
    expect((await readVersion(f1.versionId))?.build_status).toBe('ready');
    expect((await readRun(f1.runId)).status).toBe('awaiting_approval');

    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`,
      [f1.versionId],
    );
    await runJob(
      {
        kind: PLAYBOOK_MOVE_RESUME_JOB,
        runId: f1.runId,
        moveId: f1.moveId,
        versionId: f1.versionId,
        approved: true,
        traceId: 'trace_seed',
      },
      { checkpointer: cp, useUngated: true },
    );
    expect((await readVersion(f1.versionId))?.status).toBe('approved');
    expect((await readRun(f1.runId)).status).toBe('completed');

    // 2. Failure
    const f2 = await seedBuildingVersion('queued');
    await runJob(startPayload(f2), {
      modelPort: new FakeMoveBuilderModel({
        failRound1: false,
        failTaskOnce: 'playbook.move.review',
        failErrorMessage: 'Boom',
      }),
      useUngated: true,
    });
    expect((await readVersion(f2.versionId))?.build_status).toBe('failed');
    expect((await readRun(f2.runId)).status).toBe('failed');
  });

  it('[REQ-playbook-020.S1] redelivered start job on a running or awaiting_approval run is a no-op (Postgres)', async () => {
    // Case 1: already running
    const f1 = await seedBuildingVersion('running');
    const before1 = await readRun(f1.runId);
    const model1 = new FakeMoveBuilderModel({ failRound1: false });
    await expect(runJob(startPayload(f1), { modelPort: model1, useUngated: true })).resolves.toBeUndefined();
    expect(model1.draftCalls).toBe(0);
    expect((await readRun(f1.runId)).events).toHaveLength(before1.events.length);

    // Case 2: already awaiting_approval
    const f2 = await seedBuildingVersion('queued');
    await runJob(startPayload(f2), { useUngated: true });
    const before2 = await readRun(f2.runId);
    expect(before2.status).toBe('awaiting_approval');
    const model2 = new FakeMoveBuilderModel({ failRound1: false });
    await expect(runJob(startPayload(f2), { modelPort: model2, useUngated: true })).resolves.toBeUndefined();
    expect(model2.draftCalls).toBe(0);
    expect((await readRun(f2.runId)).status).toBe('awaiting_approval');
    expect((await readRun(f2.runId)).events).toHaveLength(before2.events.length);
  });

  it('[REQ-playbook-020.S2] retry after a finalize failure resumes with durable approval without pausing again (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const dbUrl = t.pool.options.connectionString;
    if (!dbUrl) throw new Error('Test pool missing connectionString');

    const cp = createPostgresCheckpointer(dbUrl, 'langgraph');
    await cp.setup();
    try {
      // 1. Run to awaiting_approval
      await runJob(startPayload(f), { checkpointer: cp.checkpointer, useUngated: true });
      // 2. Simulate owner Approve committed (approving) and finalize failing transiently
      await t.pool.query(
        `UPDATE playbook_move_versions
         SET build_status = 'building', failed_task = NULL, failed_error = NULL
         WHERE id = $1`,
        [f.versionId],
      );
      // Fail the resume via a broken store write or simulate failed finalize -> retry
      const retryRunId = `run_${randomUUID()}`;
      await t.pool.query(
        `INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', 'playbook-move:retry')`,
        [retryRunId],
      );
      await t.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed')`,
        [retryRunId],
      );
      await t.pool.query(
        `UPDATE playbook_move_versions SET active_run_id = $2, build_status = 'building' WHERE id = $1`,
        [f.versionId, retryRunId],
      );

      // Retry of failedTask = playbook.move.finalize must resume with durable approval and complete (never pause again)
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: retryRunId,
          moveId: f.moveId,
          versionId: f.versionId,
          failedTask: 'playbook.move.finalize',
          retryCount: 1,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, useUngated: true },
      );

      const v = await readVersion(f.versionId);
      expect(v?.status).toBe('approved');
      expect(v?.build_status).toBe('ready');
      const run = await readRun(retryRunId);
      expect(run.status).toBe('completed');
      expect(run.events.some((e) => e.type === 'awaiting_approval')).toBe(false);
    } finally {
      await cp.close();
    }
  });

  it('[REQ-playbook-020.S3] checkpointer read error on retry fails on the retried task and never restarts from draft (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const model = new FakeMoveBuilderModel({ failRound1: false });
    const brokenCheckpointer = {
      getTuple: async () => {
        throw new Error('Postgres connection reset');
      },
      list: async function* () {},
      put: async () => ({ configurable: {} }),
      putWrites: async () => {},
    } as unknown as BaseCheckpointSaver;

    await runJob(
      {
        kind: PLAYBOOK_MOVE_RETRY_JOB,
        runId: f.runId,
        moveId: f.moveId,
        versionId: f.versionId,
        failedTask: 'playbook.move.review',
        retryCount: 1,
        traceId: 'trace_seed',
      },
      { checkpointer: brokenCheckpointer, modelPort: model, useUngated: true },
    );

    expect(model.draftCalls).toBe(0);
    const v = await readVersion(f.versionId);
    expect(v?.build_status).toBe('failed');
    expect(v?.failed_task).toBe('playbook.move.review');
    expect((await readRun(f.runId)).status).toBe('failed');
  });

  it('[REQ-playbook-020.S4] stalled playbook job closes running and approving runs explicitly via failAbandonedRun (Postgres)', async () => {
    const store = new PlaybookMoveStore(t.pool) as PlaybookMoveStore & {
      failAbandonedRun?: (input: {
        versionId: string;
        runId: string;
        reason: string;
      }) => Promise<unknown>;
    };
    expect(typeof store.failAbandonedRun).toBe('function');

    // Case 1: running start job whose last step was playbook.move.review
    const f1 = await seedBuildingVersion('running');
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 3, 'step', '{"node":"playbook.move.review"}'::jsonb, 'trace_seed')`,
      [f1.runId],
    );
    await store.failAbandonedRun!({
      versionId: f1.versionId,
      runId: f1.runId,
      reason: 'job stalled more than allowable limit',
    });
    expect((await readVersion(f1.versionId))?.build_status).toBe('failed');
    expect((await readVersion(f1.versionId))?.failed_task).toBe('playbook.move.review');
    expect((await readRun(f1.runId)).status).toBe('failed');

    // Case 2: approving run (awaiting_approval)
    const f2 = await seedBuildingVersion('queued');
    await t.pool.query(`UPDATE runs SET status = 'awaiting_approval' WHERE id = $1`, [f2.runId]);
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'awaiting_approval', '{}'::jsonb, 'trace_seed')`,
      [f2.runId],
    );
    await store.failAbandonedRun!({
      versionId: f2.versionId,
      runId: f2.runId,
      reason: 'job stalled more than allowable limit',
    });
    expect((await readVersion(f2.versionId))?.build_status).toBe('failed');
    expect((await readVersion(f2.versionId))?.failed_task).toBe('playbook.move.finalize');
    expect((await readRun(f2.runId)).status).toBe('failed');
  });

  it('[REQ-playbook-011.S1] a retry of a review failure on a thread that already holds the approval pause re-runs review and pauses, so the owner can approve and finalize (Postgres)', async () => {
    const f = await seedBuildingVersion('queued');
    const dbUrl = t.pool.options.connectionString;
    if (!dbUrl) throw new Error('Test pool missing connectionString');

    const cp = createPostgresCheckpointer(dbUrl, 'langgraph');
    await cp.setup();
    try {
      // 1. The build passes review and its checkpoint thread holds the pause (the version's own
      //    thread, `thread_id = run_1`).
      await runJob(startPayload(f), {
        checkpointer: cp.checkpointer,
        modelPort: new FakeMoveBuilderModel({ failRound1: false }),
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readRun(f.runId)).status).toBe('awaiting_approval');

      // 2. The failure the owner Retries is a transient `playbook.move.review` failure on that
      //    same build thread: the version is `failed` at review while `thread_id` still points at
      //    the checkpoint that already holds the approval pause (the state the journey seeds, and
      //    the state a build stalled inside approval_gate leaves behind: REQ-playbook-020 M2).
      const failedRunId = `run_${randomUUID()}`;
      await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'failed', 'review')`, [
        failedRunId,
      ]);
      await t.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, 1, 'failed', $2::jsonb, 'trace_seed')`,
        [failedRunId, JSON.stringify({ failedTask: 'playbook.move.review' })],
      );
      await t.pool.query(
        `UPDATE playbook_move_versions
         SET build_status = 'failed', active_run_id = $2, failed_task = 'playbook.move.review',
             failed_error = 'Transient review timeout', review_run = NULL
         WHERE id = $1`,
        [f.versionId, failedRunId],
      );
      expect(await readVersion(f.versionId)).toMatchObject({
        status: 'proposed',
        build_status: 'failed',
        failed_task: 'playbook.move.review',
        thread_id: f.runId,
      });

      // 3. Retry #1 runs on the version's own checkpoint thread and re-enters at the task that
      //    failed, so it re-runs review and reaches the approval pause instead of returning above
      //    it (REQ-playbook-011 M2, N1).
      const retryRunId = `run_${randomUUID()}`;
      await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', 'retry')`, [
        retryRunId,
      ]);
      await t.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed')`,
        [retryRunId],
      );
      await t.pool.query(
        `UPDATE playbook_move_versions
         SET build_status = 'building', active_run_id = $2, failed_task = NULL,
             failed_error = NULL, retry_count = 1
         WHERE id = $1`,
        [f.versionId, retryRunId],
      );

      const retryModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: retryRunId,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          failedTask: 'playbook.move.review',
          retryCount: 1,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: retryModel, useUngated: true },
      );

      expect(retryModel.draftCalls).toBe(0);
      const paused = await readVersion(f.versionId);
      // The retry reaches the approval pause: the version is ready and its run awaits approval,
      // so the owner's Approve has something to resume.
      expect(paused).toMatchObject({
        status: 'proposed',
        build_status: 'ready',
        failed_task: null,
        active_run_id: retryRunId,
        thread_id: f.runId,
      });
      // It re-entered at the task that failed instead of resuming above the paused review.
      expect(retryModel.reviewCalls).toBe(1);
      const retryRun = await readRun(retryRunId);
      expect(retryRun.status).toBe('awaiting_approval');
      expect(retryRun.events.some((event) => event.type === 'awaiting_approval')).toBe(true);

      // 4. The owner's Approve now has a paused run to resume, and it finalizes the version.
      await t.pool.query(
        `UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`,
        [f.versionId],
      );
      const approveModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: retryRunId,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: approveModel, useUngated: true },
      );

      expect(approveModel.draftCalls).toBe(0);
      expect(approveModel.reviewCalls).toBe(0);
      expect(await readVersion(f.versionId)).toMatchObject({
        status: 'approved',
        build_status: 'ready',
      });
      const approvedRun = await readRun(retryRunId);
      expect(approvedRun.status).toBe('completed');
      expect(approvedRun.events.some((event) => event.type === 'completed')).toBe(true);
    } finally {
      await cp.close();
    }
  }, 60_000);
});

describe('Playbook worker Postgres durability, transaction, and redelivery invariants', () => {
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

describe('Playbook worker PostgresSaver multi-retry threadId invariants', () => {
  it('[REQ-playbook-020.S6] approve-resume after one retry uses the carried threadId on PostgresSaver without re-running draft', async () => {
    const f = await seedBuildingVersion();
    const cp = createPostgresCheckpointer(t.pool.options.connectionString!, 'langgraph');
    await cp.setup();
    try {
      // run1 drafts, then fails transiently in review (checkpoint persisted on thread_id = run1)
      const failingReviewModel: MoveBuilderModelPort = {
        draftMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).draftMove(input),
        reviewMove: async () => {
          throw new Error('Transient review timeout');
        },
        reviseMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).reviseMove(input),
      };
      await runJob(startPayload(f), {
        checkpointer: cp.checkpointer,
        modelPort: failingReviewModel,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');
      expect((await readVersion(f.versionId))?.failed_task).toBe('playbook.move.review');

      // Retry #1 creates run2 targeting thread_id = run1 -> finishes review and pauses ready
      const run2 = await seedRetryRun(f.versionId, 1);
      const retryModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: run2,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          failedTask: 'playbook.move.review',
          retryCount: 1,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: retryModel, useUngated: true },
      );
      expect(retryModel.draftCalls).toBe(0);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readRun(run2)).status).toBe('awaiting_approval');

      // Owner approves -> resume job carries runId = run2 AND threadId = run1
      await t.pool.query(`UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`, [
        f.versionId,
      ]);
      const resumeModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: run2,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          traceId: 'trace_seed',
        } as PlaybookMoveJobData,
        { checkpointer: cp.checkpointer, modelPort: resumeModel, useUngated: true },
      );

      expect(resumeModel.draftCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect((await readRun(run2)).status).toBe('completed');
    } finally {
      await cp.close();
    }
  });

  it('[REQ-playbook-020.S8] approve-resume after two retries resumes the original PostgresSaver thread without re-running draft', async () => {
    const f = await seedBuildingVersion();
    const cp = createPostgresCheckpointer(t.pool.options.connectionString!, 'langgraph');
    await cp.setup();
    try {
      const failingReviewModel: MoveBuilderModelPort = {
        draftMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).draftMove(input),
        reviewMove: async () => {
          throw new Error('Transient review timeout');
        },
        reviseMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).reviseMove(input),
      };
      // run1 fails in review
      await runJob(startPayload(f), {
        checkpointer: cp.checkpointer,
        modelPort: failingReviewModel,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // Retry #1 (run2 on thread run1) fails transiently in review a second time
      const run2 = await seedRetryRun(f.versionId, 1);
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: run2,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          failedTask: 'playbook.move.review',
          retryCount: 1,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: failingReviewModel, useUngated: true },
      );
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // Retry #2 (run3 on thread run1) passes review and pauses ready
      const run3 = await seedRetryRun(f.versionId, 2);
      const retry2Model = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: run3,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          failedTask: 'playbook.move.review',
          retryCount: 2,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: retry2Model, useUngated: true },
      );
      expect(retry2Model.draftCalls).toBe(0);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readRun(run3)).status).toBe('awaiting_approval');

      // Owner approves -> resume job carries runId = run3 AND threadId = run1
      await t.pool.query(`UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`, [
        f.versionId,
      ]);
      const resumeModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: run3,
          threadId: f.runId,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          traceId: 'trace_seed',
        } as PlaybookMoveJobData,
        { checkpointer: cp.checkpointer, modelPort: resumeModel, useUngated: true },
      );

      expect(resumeModel.draftCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect((await readRun(run3)).status).toBe('completed');
    } finally {
      await cp.close();
    }
  });
});

describe('Playbook worker PostgresSaver fresh buildVersion thread invariants', () => {
  it('[REQ-playbook-020.S9] fresh build after failure checkpoints on run2 and approve-resume on threadId=run2 finalizes without re-running draft or review', async () => {
    const f = await seedBuildingVersion();
    const cp = createPostgresCheckpointer(t.pool.options.connectionString!, 'langgraph');
    await cp.setup();
    try {
      // 1. run1 drafts and fails in review (checkpoint persisted on thread_id = run1)
      const failingReviewModel: MoveBuilderModelPort = {
        draftMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).draftMove(input),
        reviewMove: async () => {
          throw new Error('Initial review failure');
        },
        reviseMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).reviseMove(input),
      };
      await runJob(startPayload(f, f.runId), {
        checkpointer: cp.checkpointer,
        modelPort: failingReviewModel,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // 2. Fresh buildVersion starts run2 -> PLAYBOOK_MOVE_START_JOB checkpoints on thread_id = run2
      const run2 = await seedFreshBuildRun(f.versionId);
      const freshModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(startPayload(f, run2), {
        checkpointer: cp.checkpointer,
        modelPort: freshModel,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readVersion(f.versionId))?.thread_id).toBe(run2);
      expect((await readRun(run2)).status).toBe('awaiting_approval');

      // 3. Approve resumes thread_id = run2 (NOT stale run1) -> finalizes cleanly
      await t.pool.query(`UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`, [
        f.versionId,
      ]);
      const resumeModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: run2,
          threadId: run2,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: resumeModel, useUngated: true },
      );

      expect(resumeModel.draftCalls).toBe(0);
      expect(resumeModel.reviewCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect((await readRun(run2)).status).toBe('completed');
    } finally {
      await cp.close();
    }
  });

  it('[REQ-playbook-020.S10] retry and approve after a fresh buildVersion on a failed version both resume run2 thread on PostgresSaver without re-running draft', async () => {
    const f = await seedBuildingVersion();
    const cp = createPostgresCheckpointer(t.pool.options.connectionString!, 'langgraph');
    await cp.setup();
    try {
      const failingReviewModel: MoveBuilderModelPort = {
        draftMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).draftMove(input),
        reviewMove: async () => {
          throw new Error('Transient review timeout');
        },
        reviseMove: (input) => new FakeMoveBuilderModel({ failRound1: false }).reviseMove(input),
      };

      // 1. run1 fails in review
      await runJob(startPayload(f, f.runId), {
        checkpointer: cp.checkpointer,
        modelPort: failingReviewModel,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // 2. Fresh buildVersion starts run2 -> drafts on thread_id = run2 and fails transiently in review
      const run2 = await seedFreshBuildRun(f.versionId);
      await runJob(startPayload(f, run2), {
        checkpointer: cp.checkpointer,
        modelPort: failingReviewModel,
        useUngated: true,
      });
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');
      expect((await readVersion(f.versionId))?.thread_id).toBe(run2);

      // 3. Retry (run3) resumes thread_id = run2 without re-running draft and pauses ready
      const run3 = await seedRetryRun(f.versionId, 1);
      const retryModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: run3,
          threadId: run2,
          moveId: f.moveId,
          versionId: f.versionId,
          failedTask: 'playbook.move.review',
          retryCount: 1,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: retryModel, useUngated: true },
      );
      expect(retryModel.draftCalls).toBe(0);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readRun(run3)).status).toBe('awaiting_approval');

      // 4. Approve (run3) resumes thread_id = run2 without re-running draft or review
      await t.pool.query(`UPDATE playbook_move_versions SET build_status = 'building' WHERE id = $1`, [
        f.versionId,
      ]);
      const resumeModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(
        {
          kind: PLAYBOOK_MOVE_RESUME_JOB,
          runId: run3,
          threadId: run2,
          moveId: f.moveId,
          versionId: f.versionId,
          approved: true,
          traceId: 'trace_seed',
        },
        { checkpointer: cp.checkpointer, modelPort: resumeModel, useUngated: true },
      );

      expect(resumeModel.draftCalls).toBe(0);
      expect(resumeModel.reviewCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect((await readRun(run3)).status).toBe('completed');
    } finally {
      await cp.close();
    }
  });
});
