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
  return { moveId, versionId, key, runId };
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

async function createRetryRun(versionId: string, retryCount: number): Promise<string> {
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
  }>(
    `SELECT status, build_status, failed_task, active_run_id FROM playbook_move_versions WHERE id = $1`,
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
    workerId: 'worker_r3_pg',
  });
}

describe('Playbook worker round-3 PostgresSaver red tests (D11, D12)', () => {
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
      await runJob(startPayload(f), cp.checkpointer, failingReviewModel);
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');
      expect((await readVersion(f.versionId))?.failed_task).toBe('playbook.move.review');

      // Retry #1 creates run2 targeting thread_id = run1 -> finishes review and pauses ready
      const run2 = await createRetryRun(f.versionId, 1);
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
        cp.checkpointer,
        retryModel,
      );
      expect(retryModel.draftCalls).toBe(0);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect(await readRunStatus(run2)).toBe('awaiting_approval');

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
        cp.checkpointer,
        resumeModel,
      );

      expect(resumeModel.draftCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect(await readRunStatus(run2)).toBe('completed');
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
      await runJob(startPayload(f), cp.checkpointer, failingReviewModel);
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // Retry #1 (run2 on thread run1) fails transiently in review a second time
      const run2 = await createRetryRun(f.versionId, 1);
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
        cp.checkpointer,
        failingReviewModel,
      );
      expect((await readVersion(f.versionId))?.build_status).toBe('failed');

      // Retry #2 (run3 on thread run1) passes review and pauses ready
      const run3 = await createRetryRun(f.versionId, 2);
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
        cp.checkpointer,
        retry2Model,
      );
      expect(retry2Model.draftCalls).toBe(0);
      expect((await readVersion(f.versionId))?.build_status).toBe('ready');
      expect(await readRunStatus(run3)).toBe('awaiting_approval');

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
        cp.checkpointer,
        resumeModel,
      );

      expect(resumeModel.draftCalls).toBe(0);
      const vAfter = await readVersion(f.versionId);
      expect(vAfter?.status).toBe('approved');
      expect(vAfter?.build_status).toBe('ready');
      expect(await readRunStatus(run3)).toBe('completed');
    } finally {
      await cp.close();
    }
  });
});
