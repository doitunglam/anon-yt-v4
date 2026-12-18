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
  createPostgresCheckpointer,
  type MoveBuilderModelPort,
} from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunEventStore } from './run/event-store.js';
import { executePlaybookMoveJob } from './playbook-move-handler.js';
import { PlaybookMoveStore } from './playbook-move-store.js';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';

let t: WorkerTestDatabase;
let events: RunEventStore;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  events = new RunEventStore(t.pool, t.redisUrl);
}, 60_000);

afterAll(async () => {
  await events?.close();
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

async function seedBuildingVersion(): Promise<MoveFixture> {
  const moveId = `move_${randomUUID()}`;
  const versionId = `mv_${randomUUID()}`;
  const key = `move-${randomUUID().slice(0, 8)}`;
  const runId = `run_${randomUUID()}`;

  await t.pool.query(`INSERT INTO playbook_moves (id, key, name) VALUES ($1, $2, 'Number Lands')`, [
    moveId,
    key,
  ]);
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`, [
    runId,
    `playbook-move:${key}:v1`,
  ]);
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed')`,
    [runId],
  );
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

async function readVersion(versionId: string) {
  const res = await t.pool.query<{
    status: string;
    build_status: string;
    failed_task: string | null;
    active_run_id: string | null;
    thread_id: string | null;
  }>(
    `SELECT status, build_status, failed_task, active_run_id, thread_id FROM playbook_move_versions WHERE id = $1`,
    [versionId],
  );
  return res.rows[0] ?? null;
}

async function readRunStatus(runId: string) {
  const res = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [
    runId,
  ]);
  return res.rows[0]?.status ?? null;
}

function runJob(
  jobData: PlaybookMoveJobData,
  checkpointer: BaseCheckpointSaver,
  modelPort: MoveBuilderModelPort,
) {
  return executePlaybookMoveJob(jobData, {
    checkpointer,
    eventEmitter: events,
    moveStore: new PlaybookMoveStore(t.pool),
    modelPort,
    workerId: 'worker_r4_pg',
  });
}

describe('Playbook worker round-4 PostgresSaver tests (D14: fresh buildVersion thread)', () => {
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
      await runJob(startPayload(f, f.runId), cp.checkpointer, failingReviewModel);
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // 2. Fresh buildVersion starts run2 -> PLAYBOOK_MOVE_START_JOB checkpoints on thread_id = run2
      const run2 = await seedFreshBuildRun(f.versionId);
      const freshModel = new FakeMoveBuilderModel({ failRound1: false });
      await runJob(startPayload(f, run2), cp.checkpointer, freshModel);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect((await readVersion(f.versionId))?.thread_id).toBe(run2);
      expect(await readRunStatus(run2)).toBe('awaiting_approval');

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
        cp.checkpointer,
        resumeModel,
      );

      expect(resumeModel.draftCalls).toBe(0);
      expect(resumeModel.reviewCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect(await readRunStatus(run2)).toBe('completed');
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
      await runJob(startPayload(f, f.runId), cp.checkpointer, failingReviewModel);
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // 2. Fresh buildVersion starts run2 -> drafts on thread_id = run2 and fails transiently in review
      const run2 = await seedFreshBuildRun(f.versionId);
      await runJob(startPayload(f, run2), cp.checkpointer, failingReviewModel);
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
        cp.checkpointer,
        retryModel,
      );
      expect(retryModel.draftCalls).toBe(0);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect(await readRunStatus(run3)).toBe('awaiting_approval');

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
        cp.checkpointer,
        resumeModel,
      );

      expect(resumeModel.draftCalls).toBe(0);
      expect(resumeModel.reviewCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect(await readRunStatus(run3)).toBe('completed');
    } finally {
      await cp.close();
    }
  });
});
