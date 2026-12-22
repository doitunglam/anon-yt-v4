import {
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  type PlaybookMoveJobData,
  type PlaybookMoveStartJobData,
} from '@aio/agent-events';
import {
  FakeMoveBuilderModel,
  MOVE_DEFAULT_CHECKLIST,
  MemorySaver,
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

async function seedBuildingVersion(
  initialRunStatus: 'queued' | 'running' = 'queued',
): Promise<MoveFixture> {
  const moveId = `move_${randomUUID()}`;
  const versionId = `mv_${randomUUID()}`;
  const key = `move-${randomUUID().slice(0, 8)}`;
  const runId = `run_${randomUUID()}`;

  await t.pool.query(`INSERT INTO playbook_moves (id, key, name) VALUES ($1, $2, 'Number Lands')`, [
    moveId,
    key,
  ]);
  await t.pool.query(
    `INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)`,
    [runId, initialRunStatus, `playbook-move:${key}:v1`],
  );
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed')`,
    [runId],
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

describe('Playbook worker Postgres concurrency races', () => {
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
