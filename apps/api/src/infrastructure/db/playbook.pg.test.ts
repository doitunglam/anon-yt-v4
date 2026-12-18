import type {
  AgentEvent,
  PlaybookMoveResumeJobData,
  PlaybookMoveRetryJobData,
  PlaybookMoveStartJobData,
  RunControlMessage,
} from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PlaybookService } from '../../application/playbook.service.js';
import {
  InvalidPlaybookInputError,
  MoveNotFoundError,
  MoveVersionNotFoundError,
  PlaybookConflictError,
} from '../../domain/playbook.js';
import type { EventBus, PlaybookJobQueue } from '../../domain/ports.js';
import { createTestDatabase, interleave, type TestDatabase } from '../../testing/pg-test-db.js';
import { DrizzlePlaybookRepository } from './drizzle-playbook.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const BASE_CREATE_INPUT = {
  key: 'number-lands',
  name: 'Number Lands',
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude' as const],
  useWhen: 'A single figure carries the beat.',
  avoidWhen: 'Comparing multiple figures.',
  carries: 'graphic' as const,
  family: 'document' as const,
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default', 'compact'],
  beats: [
    { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.5 },
  ],
};

function makeService(
  db: TestDatabase['db'],
  options: { queueError?: string; onEnqueue?: () => Promise<void> } = {},
) {
  const startJobs: Array<Omit<PlaybookMoveStartJobData, 'kind'>> = [];
  const resumeJobs: Array<Omit<PlaybookMoveResumeJobData, 'kind'>> = [];
  const retryJobs: Array<Omit<PlaybookMoveRetryJobData, 'kind'>> = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];

  const playbookJobQueue: PlaybookJobQueue = {
    enqueuePlaybookMoveStart: vi.fn(async (payload) => {
      if (options.onEnqueue) await options.onEnqueue();
      if (options.queueError) throw new Error(options.queueError);
      startJobs.push(payload);
    }),
    enqueuePlaybookMoveResume: vi.fn(async (payload) => {
      if (options.onEnqueue) await options.onEnqueue();
      if (options.queueError) throw new Error(options.queueError);
      resumeJobs.push(payload);
    }),
    enqueuePlaybookMoveRetry: vi.fn(async (payload) => {
      if (options.onEnqueue) await options.onEnqueue();
      if (options.queueError) throw new Error(options.queueError);
      retryJobs.push(payload);
    }),
  };

  const eventBus: EventBus = {
    async publishEvent(event: AgentEvent) {
      publishedEvents.push(event);
    },
    async publishControl(msg: RunControlMessage) {
      controlMessages.push(msg);
    },
    async subscribeRunEvents() {
      return async () => {};
    },
  };

  const service = new PlaybookService({
    playbookRepository: new DrizzlePlaybookRepository(db),
    runRepository: new DrizzleRunRepository(db),
    playbookJobQueue,
    eventBus,
    entityIdGenerator: { nextId: () => `pb_${randomUUID()}` },
    idGenerator: {
      nextRunId: () => `run_${randomUUID()}`,
      nextTraceId: () => `trace_${randomUUID()}`,
    },
    clock: { now: () => new Date() },
  });

  return { service, startJobs, resumeJobs, retryJobs, publishedEvents, controlMessages };
}

async function seedRun(runId: string, status: string, eventTypes: string[]) {
  await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, $2, 'playbook-move:test')`, [
    runId,
    status,
  ]);
  for (const [idx, type] of eventTypes.entries()) {
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, $2, $3, '{}'::jsonb, 'trace_seed')`,
      [runId, idx + 1, type],
    );
  }
}

async function readVersion(versionId: string) {
  const res = await t.pool.query<{
    id: string;
    status: string;
    build_status: string;
    active_run_id: string | null;
    failed_task: string | null;
    failed_error: string | null;
    retry_count: number;
  }>(
    `SELECT id, status, build_status, active_run_id, failed_task, failed_error, retry_count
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

describe('Playbook API Postgres concurrency & run closure scenarios', () => {
  it('[REQ-playbook-003.S2] rejecting a paused proposed version closes its awaiting_approval run as cancelled and preserves approved v1', async () => {
    const api = makeService(t.db);
    const key = `reject-paused-${randomUUID().slice(0, 8)}`;
    const { move } = await api.service.createMove({ ...BASE_CREATE_INPUT, key });
    const v1Id = move.versions[0]!.id;

    // Lock v1 as approved, create paused v2 on run_paused
    await t.pool.query(
      `UPDATE playbook_move_versions SET status = 'approved', build_status = 'ready' WHERE id = $1`,
      [v1Id],
    );
    const v2Id = `mv_${randomUUID()}`;
    const runPaused = `run_${randomUUID()}`;
    await seedRun(runPaused, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `INSERT INTO playbook_move_versions
        (id, move_id, version_number, status, build_status, intent, evidence_types, slots, variants, beats, review_run, active_run_id)
       VALUES ($1, $2, 2, 'proposed', 'ready', 'Intent', '["magnitude"]'::jsonb, '[]'::jsonb, '["default"]'::jsonb, '[]'::jsonb, '{"passed":true,"rounds":[]}'::jsonb, $3)`,
      [v2Id, move.id, runPaused],
    );

    const out = await api.service.rejectVersion({ versionId: v2Id, note: 'Too busy' });
    expect(out.ok).toBe(true);
    expect(out.version.status).toBe('rejected');
    expect(out.version.buildStatus).toBe('idle');

    const v1Row = await readVersion(v1Id);
    expect(v1Row?.status).toBe('approved');

    // Paused run MUST be closed as cancelled with a terminal cancelled event
    const run = await readRun(runPaused);
    expect(run.status).toBe('cancelled');
    expect(run.events[run.events.length - 1]?.type).toBe('cancelled');
  });

  it('[REQ-playbook-017.S1] concurrent createMove with the same key returns CONFLICT to the loser (Postgres)', async () => {
    const key = `race-create-${randomUUID().slice(0, 8)}`;
    const a = makeService(t.gatedDb);
    const b = makeService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.createMove({ ...BASE_CREATE_INPUT, key }),
      () => b.service.createMove({ ...BASE_CREATE_INPUT, key }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) {
      expect(resA.error).toBeInstanceOf(PlaybookConflictError);
    }

    const moves = await t.pool.query(`SELECT id FROM playbook_moves WHERE key = $1`, [key]);
    expect(moves.rows).toHaveLength(1);
  });

  it('[REQ-playbook-017.S2] concurrent reviseMove on the same move returns CONFLICT to the loser (Postgres)', async () => {
    const key = `race-revise-${randomUUID().slice(0, 8)}`;
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({ ...BASE_CREATE_INPUT, key });
    await t.pool.query(
      `UPDATE playbook_move_versions SET status = 'approved', build_status = 'ready' WHERE id = $1`,
      [move.versions[0]!.id],
    );

    const a = makeService(t.gatedDb);
    const b = makeService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.reviseMove({ moveId: move.id, notes: 'Revision A' }),
      () => b.service.reviseMove({ moveId: move.id, notes: 'Revision B' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) {
      expect(resA.error).toBeInstanceOf(PlaybookConflictError);
    }

    const versions = await t.pool.query(
      `SELECT version_number FROM playbook_move_versions WHERE move_id = $1 ORDER BY version_number ASC`,
      [move.id],
    );
    expect(versions.rows.map((r) => r.version_number)).toEqual([1, 2]);
    expect(a.startJobs.length + b.startJobs.length).toBe(1);
  });

  it('[REQ-playbook-017.S3] concurrent approveVersion on a ready version enqueues one resume job (Postgres)', async () => {
    const key = `race-approve-${randomUUID().slice(0, 8)}`;
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({ ...BASE_CREATE_INPUT, key });
    const v1Id = move.versions[0]!.id;
    const runId = `run_${randomUUID()}`;
    await seedRun(runId, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready',
           active_run_id = $2,
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [v1Id, runId],
    );

    const a = makeService(t.gatedDb);
    const b = makeService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.approveVersion({ versionId: v1Id, note: 'A' }),
      () => b.service.approveVersion({ versionId: v1Id, note: 'B' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) {
      expect(resA.error).toBeInstanceOf(PlaybookConflictError);
    }
    expect(a.resumeJobs.length + b.resumeJobs.length).toBe(1);
  });

  it('[REQ-playbook-017.S4] approveVersion racing with rejectVersion on a paused version resolves cleanly in both directions (Postgres)', async () => {
    // Case 1: approve held while reject commits -> approve gets CONFLICT, run cancelled
    const setup = makeService(t.db);
    const { move: m1 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `race-ar1-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = m1.versions[0]!.id;
    const run1 = `run_${randomUUID()}`;
    await seedRun(run1, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready', active_run_id = $2,
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [v1Id, run1],
    );

    const a1 = makeService(t.gatedDb);
    const b1 = makeService(t.db);
    const r1 = await interleave(
      t,
      () => a1.service.approveVersion({ versionId: v1Id }),
      () => b1.service.rejectVersion({ versionId: v1Id, note: 'No' }),
    );

    expect(r1.b.ok).toBe(true);
    expect(r1.a.ok).toBe(false);
    if (!r1.a.ok) expect(r1.a.error).toBeInstanceOf(PlaybookConflictError);
    expect(a1.resumeJobs).toHaveLength(0);
    expect((await readVersion(v1Id))?.status).toBe('rejected');
    expect((await readRun(run1)).status).toBe('cancelled');

    // Case 2: reject held while approve commits -> reject still wins and cancels the run
    const { move: m2 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `race-ar2-${randomUUID().slice(0, 8)}`,
    });
    const v2Id = m2.versions[0]!.id;
    const run2 = `run_${randomUUID()}`;
    await seedRun(run2, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready', active_run_id = $2,
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [v2Id, run2],
    );

    const a2 = makeService(t.gatedDb);
    const b2 = makeService(t.db);
    const r2 = await interleave(
      t,
      () => a2.service.rejectVersion({ versionId: v2Id, note: 'Changed mind' }),
      () => b2.service.approveVersion({ versionId: v2Id }),
    );

    expect(r2.b.ok).toBe(true);
    expect(r2.a.ok).toBe(true);
    expect((await readVersion(v2Id))?.status).toBe('rejected');
    expect((await readVersion(v2Id))?.build_status).toBe('idle');
    expect((await readRun(run2)).status).toBe('cancelled');
  });

  it('[REQ-playbook-017.S5] concurrent buildVersion or retryMoveBuild enqueues only one job (Postgres)', async () => {
    const setup = makeService(t.db);

    // Concurrent buildVersion on idle
    const { move: m1 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `race-build-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = m1.versions[0]!.id;
    const a1 = makeService(t.gatedDb);
    const b1 = makeService(t.db);
    const r1 = await interleave(
      t,
      () => a1.service.buildVersion({ versionId: v1Id }),
      () => b1.service.buildVersion({ versionId: v1Id }),
    );
    expect(r1.b.ok).toBe(true);
    expect(r1.a.ok).toBe(false);
    if (!r1.a.ok) expect(r1.a.error).toBeInstanceOf(PlaybookConflictError);
    expect(a1.startJobs.length + b1.startJobs.length).toBe(1);

    // Concurrent retryMoveBuild on failed
    const { move: m2 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `race-retry-${randomUUID().slice(0, 8)}`,
    });
    const v2Id = m2.versions[0]!.id;
    const runFail = `run_${randomUUID()}`;
    await seedRun(runFail, 'failed', ['queued', 'running', 'failed']);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed', active_run_id = $2, failed_task = 'playbook.move.review', failed_error = 'Timeout'
       WHERE id = $1`,
      [v2Id, runFail],
    );

    const a2 = makeService(t.gatedDb);
    const b2 = makeService(t.db);
    const r2 = await interleave(
      t,
      () => a2.service.retryMoveBuild({ versionId: v2Id }),
      () => b2.service.retryMoveBuild({ versionId: v2Id }),
    );
    expect(r2.b.ok).toBe(true);
    expect(r2.a.ok).toBe(false);
    if (!r2.a.ok) expect(r2.a.error).toBeInstanceOf(PlaybookConflictError);
    expect(a2.retryJobs.length + b2.retryJobs.length).toBe(1);
  });

  it('[REQ-playbook-017.S6] createMoveUse held while rejectVersion commits fails with CONFLICT and persists no row (Postgres)', async () => {
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `race-use-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = move.versions[0]!.id;

    const a = makeService(t.gatedDb);
    const b = makeService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () =>
        a.service.createMoveUse({
          moveVersionId: v1Id,
          cutRef: 'cut_race',
          variant: 'default',
          fills: [{ slot: 'value', kind: 'figure', text: '$4B', refs: [] }],
          anchors: [{ beat: 'land', wordIndex: 1 }],
        }),
      () => b.service.rejectVersion({ versionId: v1Id }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) {
      expect(resA.error).toBeInstanceOf(PlaybookConflictError);
    }

    const uses = await t.pool.query(
      `SELECT id FROM playbook_move_uses WHERE move_version_id = $1`,
      [v1Id],
    );
    expect(uses.rows).toHaveLength(0);
  });

  it('[REQ-playbook-017.S7] failed enqueue after commit closes queued run or reverts approving state (Postgres)', async () => {
    const setup = makeService(t.db);
    const broken = makeService(t.db, { queueError: 'Redis down' });

    // Case 1: buildVersion enqueue fails -> version failed, run failed (never stuck in building)
    const { move: m1 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `enq-fail-1-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = m1.versions[0]!.id;
    await expect(broken.service.buildVersion({ versionId: v1Id })).rejects.toThrow('Redis down');
    const v1Row = await readVersion(v1Id);
    expect(v1Row?.build_status).toBe('failed');
    expect(v1Row?.failed_task).toBe('playbook.move.draft');
    expect(v1Row?.failed_error).toContain('Could not queue the job: Redis down');
    expect(v1Row?.active_run_id).toBeTruthy();
    const run1 = await readRun(v1Row!.active_run_id!);
    expect(run1.status).toBe('failed');
    expect(run1.events[run1.events.length - 1]?.type).toBe('failed');

    // Case 2: approveVersion enqueue fails -> version reverted to ready on paused run
    const { move: m2 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `enq-fail-2-${randomUUID().slice(0, 8)}`,
    });
    const v2Id = m2.versions[0]!.id;
    const run2 = `run_${randomUUID()}`;
    await seedRun(run2, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready', active_run_id = $2,
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [v2Id, run2],
    );

    await expect(broken.service.approveVersion({ versionId: v2Id })).rejects.toThrow('Redis down');
    const v2Row = await readVersion(v2Id);
    expect(v2Row?.status).toBe('proposed');
    expect(v2Row?.build_status).toBe('ready');
    expect((await readRun(run2)).status).toBe('awaiting_approval');
  });

  it('[REQ-playbook-017.S8][REQ-playbook-018.S2] rejectVersion on building and paused versions cancels active runs in the same transaction (Postgres)', async () => {
    const api = makeService(t.db);

    // Building version with running run
    const { move: m1 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `rej-building-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = m1.versions[0]!.id;
    const runBuilding = `run_${randomUUID()}`;
    await seedRun(runBuilding, 'running', ['queued', 'running']);
    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'building', active_run_id = $2 WHERE id = $1`,
      [v1Id, runBuilding],
    );

    // Paused version with awaiting_approval run
    const { move: m2 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `rej-paused2-${randomUUID().slice(0, 8)}`,
    });
    const v2Id = m2.versions[0]!.id;
    const runPaused = `run_${randomUUID()}`;
    await seedRun(runPaused, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'ready', active_run_id = $2 WHERE id = $1`,
      [v2Id, runPaused],
    );

    await api.service.rejectVersion({ versionId: v1Id, note: 'Stop build' });
    await api.service.rejectVersion({ versionId: v2Id, note: 'Discard draft' });

    const v1Row = await readVersion(v1Id);
    const v2Row = await readVersion(v2Id);
    expect(v1Row?.status).toBe('rejected');
    expect(v1Row?.build_status).toBe('idle');
    expect(v2Row?.status).toBe('rejected');
    expect(v2Row?.build_status).toBe('idle');

    const r1 = await readRun(runBuilding);
    const r2 = await readRun(runPaused);
    expect(r1.status).toBe('cancelled');
    expect(r1.events[r1.events.length - 1]?.type).toBe('cancelled');
    expect(r2.status).toBe('cancelled');
    expect(r2.events[r2.events.length - 1]?.type).toBe('cancelled');
  });

  it('[REQ-playbook-019.S1] run-creating actions store startInput in the seq-1 queued event in Postgres', async () => {
    const api = makeService(t.db);
    const { move } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `start-input-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = move.versions[0]!.id;

    const built = await api.service.buildVersion({ versionId: v1Id, notes: 'Tighten hold' });
    const evRes = await t.pool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM run_events WHERE run_id = $1 AND seq = 1 AND type = 'queued'`,
      [built.runId],
    );
    expect(evRes.rows).toHaveLength(1);
    const startInput = evRes.rows[0]?.payload.startInput as Record<string, unknown> | undefined;
    expect(startInput).toBeDefined();
    expect(startInput?.ownerNotes).toBe('Tighten hold');
    expect(startInput?.versionId).toBe(v1Id);
    expect(api.startJobs[0]?.ownerNotes).toBe('Tighten hold');
  });

  it('[REQ-playbook-019.S2] committed terminal failed and cancelled events are published to eventBus (Postgres)', async () => {
    const setup = makeService(t.db);
    const broken = makeService(t.db, { queueError: 'Redis down' });

    // Failed enqueue must publish terminal failed event
    const { move: m1 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `pub-fail-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = m1.versions[0]!.id;
    await expect(broken.service.buildVersion({ versionId: v1Id })).rejects.toThrow('Redis down');
    expect(broken.publishedEvents.some((e) => e.type === 'failed')).toBe(true);

    // rejectVersion on paused version must publish terminal cancelled event
    const api = makeService(t.db);
    const { move: m2 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `pub-cancel-${randomUUID().slice(0, 8)}`,
    });
    const v2Id = m2.versions[0]!.id;
    const run2 = `run_${randomUUID()}`;
    await seedRun(run2, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions SET build_status = 'ready', active_run_id = $2 WHERE id = $1`,
      [v2Id, run2],
    );
    await api.service.rejectVersion({ versionId: v2Id, note: 'Discard' });
    expect(api.publishedEvents.some((e) => e.type === 'cancelled' && e.runId === run2)).toBe(true);
  });
});

describe('Playbook API Postgres enqueue, retry, and lock-validation invariants', () => {
  it('[REQ-playbook-018.S1] (D1) createMove({ startBuild: true }) persists build_status=building and active_run_id=runId in the same transaction (Postgres)', async () => {
    const api = makeService(t.db);
    const key = `r2-d1-create-${randomUUID().slice(0, 8)}`;
    const out = await api.service.createMove({ ...BASE_CREATE_INPUT, key, startBuild: true });

    expect(out.runId).toBeTruthy();
    const versionId = out.move.versions[0]!.id;
    const row = await readVersion(versionId);
    expect(row?.build_status).toBe('building');
    expect(row?.active_run_id).toBe(out.runId);
    expect(out.move.versions[0]!.buildStatus).toBe('building');
    expect(out.move.versions[0]!.activeRunId).toBe(out.runId);

    const run = await readRun(out.runId!);
    expect(run.status).toBe('queued');
    expect(run.events[0]?.type).toBe('queued');
    expect(run.events[0]?.payload.startInput).toBeDefined();
  });

  it('[REQ-playbook-017.S7] (D1) createMove({ startBuild: true }) and resolveSceneNeed (create) failed enqueue run failQueuedRun cleanup and publish failed event (Postgres)', async () => {
    // Case 1: createMove({ startBuild: true }) enqueue failure
    const broken1 = makeService(t.db, { queueError: 'Redis down' });
    const key = `r2-d1-enq-${randomUUID().slice(0, 8)}`;
    await expect(
      broken1.service.createMove({ ...BASE_CREATE_INPUT, key, startBuild: true }),
    ).rejects.toThrow('Redis down');

    const moveRes = await t.pool.query<{ id: string }>(
      `SELECT id FROM playbook_moves WHERE key = $1`,
      [key],
    );
    const vRes = await t.pool.query<{
      id: string;
      build_status: string;
      active_run_id: string | null;
      failed_task: string | null;
      failed_error: string | null;
    }>(
      `SELECT id, build_status, active_run_id, failed_task, failed_error
       FROM playbook_move_versions WHERE move_id = $1`,
      [moveRes.rows[0]!.id],
    );
    const v = vRes.rows[0]!;
    expect(v.build_status).toBe('failed');
    expect(v.failed_task).toBe('playbook.move.draft');
    expect(v.failed_error).toContain('Could not queue the job: Redis down');
    expect(v.active_run_id).toBeTruthy();

    const run1 = await readRun(v.active_run_id!);
    expect(run1.status).toBe('failed');
    const lastEv1 = run1.events[run1.events.length - 1]!;
    expect(lastEv1.type).toBe('failed');
    expect(
      broken1.publishedEvents.some(
        (e) => e.type === 'failed' && e.runId === v.active_run_id && e.seq === lastEv1.seq,
      ),
    ).toBe(true);

    // Case 2: resolveSceneNeed (create path) enqueue failure
    const broken2 = makeService(t.db, { queueError: 'Redis down' });
    const uniqueIntent = `Unmatched consequence ${randomUUID().slice(0, 8)}`;
    await expect(
      broken2.service.resolveSceneNeed({
        intent: uniqueIntent,
        feel: 'crisp',
        evidence: 'consequence',
        materialKinds: ['filing-excerpt'],
      }),
    ).rejects.toThrow('Redis down');

    const stuck = await t.pool.query(
      `SELECT v.id, v.build_status, r.status AS run_status
       FROM playbook_move_versions v
       LEFT JOIN runs r ON r.id = v.active_run_id
       WHERE v.intent = $1`,
      [uniqueIntent],
    );
    expect(stuck.rows).toHaveLength(1);
    expect(stuck.rows[0]?.build_status).toBe('failed');
    expect(stuck.rows[0]?.run_status).toBe('failed');
    expect(broken2.publishedEvents.some((e) => e.type === 'failed')).toBe(true);
  });

  it('[REQ-playbook-019.S1] (D2) retryMoveBuild creates a NEW queued run on the same thread, inherits committed startInput inside the tx, and publishes committed seq (Postgres)', async () => {
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r2-d2-retry-${randomUUID().slice(0, 8)}`,
    });
    const vId = move.versions[0]!.id;

    // Start initial build so run1 has a real seq-1 queued event carrying startInput
    const built = await setup.service.buildVersion({
      versionId: vId,
      notes: 'Committed original notes',
    });
    const run1 = built.runId;

    // Simulate run1 failing transiently on playbook.move.review
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run1]);
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'running', '{}'::jsonb, 'trace_seed'),
              ($1, 3, 'step', '{"node":"playbook.move.review"}'::jsonb, 'trace_seed'),
              ($1, 4, 'failed', '{"failedTask":"playbook.move.review","error":"Boom"}'::jsonb, 'trace_seed')`,
      [run1],
    );
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed', failed_task = 'playbook.move.review', failed_error = 'Boom',
           notes = 'Stale row notes that must not override inherited startInput'
       WHERE id = $1`,
      [vId],
    );

    const api = makeService(t.db);
    const retried = await api.service.retryMoveBuild({ versionId: vId });

    // 1. Retry MUST create a NEW queued run (never reusing terminal run1)
    expect(retried.runId).not.toBe(run1);

    // 2. Old terminal run1 MUST remain untouched with failed as its last event (REQ-playbook-016 N3)
    const oldRun = await readRun(run1);
    expect(oldRun.status).toBe('failed');
    expect(oldRun.events).toHaveLength(4);
    expect(oldRun.events[oldRun.events.length - 1]?.type).toBe('failed');

    // 3. New run MUST be queued with seq-1 queued event inheriting startInput inside the tx
    const newRun = await readRun(retried.runId);
    expect(newRun.status).toBe('queued');
    expect(newRun.events).toHaveLength(1);
    expect(newRun.events[0]?.type).toBe('queued');
    expect(newRun.events[0]?.seq).toBe(1);
    const inherited = newRun.events[0]?.payload.startInput as Record<string, unknown> | undefined;
    expect(inherited).toBeDefined();
    expect(inherited?.ownerNotes).toBe('Committed original notes');

    // 4. Version points to the new run in building state
    const vRow = await readVersion(vId);
    expect(vRow?.active_run_id).toBe(retried.runId);
    expect(vRow?.build_status).toBe('building');

    // 5. Published event carries the real committed runId and seq
    const pubQueued = api.publishedEvents.find((e) => e.type === 'queued');
    expect(pubQueued?.runId).toBe(retried.runId);
    expect(pubQueued?.seq).toBe(newRun.events[0]!.seq);

    // 6. Enqueued retry job targets the same thread (run1) under the new runId
    expect(api.retryJobs).toHaveLength(1);
    expect(api.retryJobs[0]?.runId).toBe(retried.runId);
    expect((api.retryJobs[0] as Record<string, unknown>).threadId).toBe(run1);
  });

  it('[REQ-playbook-017.S7] (D7) failed enqueue publishes only actually committed failed events (never on approveVersion revert or concurrently rejected run) (Postgres)', async () => {
    const setup = makeService(t.db);

    // Case 1: approveVersion enqueue fails -> reverts to ready, MUST NOT publish a fake failed event
    const brokenApprove = makeService(t.db, { queueError: 'Redis down' });
    const { move: m1 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r2-d7-approve-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = m1.versions[0]!.id;
    const run1 = `run_${randomUUID()}`;
    await seedRun(run1, 'awaiting_approval', ['queued', 'running', 'awaiting_approval']);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready', active_run_id = $2,
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [v1Id, run1],
    );

    await expect(brokenApprove.service.approveVersion({ versionId: v1Id })).rejects.toThrow(
      'Redis down',
    );
    expect((await readVersion(v1Id))?.build_status).toBe('ready');
    expect((await readRun(run1)).status).toBe('awaiting_approval');
    expect(brokenApprove.publishedEvents.some((e) => e.type === 'failed')).toBe(false);

    // Case 2: buildVersion enqueue fails after owner concurrently rejected -> failQueuedRun returns null -> MUST NOT publish fake failed event
    const { move: m2 } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r2-d7-race-${randomUUID().slice(0, 8)}`,
    });
    const v2Id = m2.versions[0]!.id;
    const brokenBuild = makeService(t.db, {
      queueError: 'Redis down',
      onEnqueue: async () => {
        await setup.service.rejectVersion({
          versionId: v2Id,
          note: 'Owner rejected during enqueue',
        });
      },
    });

    await expect(brokenBuild.service.buildVersion({ versionId: v2Id })).rejects.toThrow(
      'Redis down',
    );
    expect((await readVersion(v2Id))?.status).toBe('rejected');
    expect(brokenBuild.publishedEvents.some((e) => e.type === 'failed')).toBe(false);
  });

  it('[REQ-playbook-019.S2] (D7) failed enqueue retries failQueuedRun in finally keeping the first real reason and publishes the committed failed event (Postgres)', async () => {
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r2-d7-finally-${randomUUID().slice(0, 8)}`,
    });
    const vId = move.versions[0]!.id;

    const failFired: Array<() => boolean> = [];
    const broken = makeService(t.gatedDb, {
      queueError: 'Redis down',
      onEnqueue: async () => {
        // Make the first locking query of failQueuedRun (inside catch) fail once so cleanup must
        // retry in finally and still preserve the original 'Redis down' reason.
        failFired.push(
          t.gate.failNext(
            (sql) => /\bfor\s+(update|share)\b/i.test(sql),
            'connection terminated unexpectedly',
          ).fired,
        );
      },
    });

    await expect(broken.service.buildVersion({ versionId: vId })).rejects.toThrow();
    expect(failFired.some((fn) => fn())).toBe(true);

    const vRow = await readVersion(vId);
    expect(vRow?.build_status).toBe('failed');
    expect(vRow?.failed_task).toBe('playbook.move.draft');
    expect(vRow?.failed_error).toContain('Could not queue the job: Redis down');
    expect(vRow?.active_run_id).toBeTruthy();

    const run = await readRun(vRow!.active_run_id!);
    expect(run.status).toBe('failed');
    const committedFailed = run.events[run.events.length - 1]!;
    expect(committedFailed.type).toBe('failed');
    expect(
      broken.publishedEvents.some(
        (e) =>
          e.type === 'failed' &&
          e.runId === vRow!.active_run_id &&
          e.seq === committedFailed.seq,
      ),
    ).toBe(true);
  });

  it('[REQ-playbook-001.S4] (D9) concurrent delete during owner action maps to MoveVersionNotFoundError or MoveNotFoundError (not raw Error) (Postgres)', async () => {
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r2-d9-del-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = move.versions[0]!.id;

    const a = makeService(t.gatedDb);
    const res = await interleave(
      t,
      () => a.service.rejectVersion({ versionId: v1Id }),
      async () => {
        await t.pool.query(`DELETE FROM playbook_moves WHERE id = $1`, [move.id]);
      },
    );

    expect(res.a.ok).toBe(false);
    if (!res.a.ok) {
      expect(
        res.a.error instanceof MoveVersionNotFoundError ||
          res.a.error instanceof MoveNotFoundError,
      ).toBe(true);
    }
  });

  it('[REQ-playbook-004.S2] (D9) createMoveUse validates variant, slots, and anchors under the FOR SHARE lock (Postgres)', async () => {
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r2-d9-use-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = move.versions[0]!.id;

    // A's createMoveUse passes any pre-lock read for variant 'compact', then is held at its
    // FOR SHARE lock while B removes 'compact' from the version's variants. Under the lock,
    // createMoveUse MUST re-validate against the locked row and reject with InvalidPlaybookInputError.
    const a = makeService(t.gatedDb);
    const res = await interleave(
      t,
      () =>
        a.service.createMoveUse({
          moveVersionId: v1Id,
          cutRef: 'cut_lock_val',
          variant: 'compact',
          fills: [{ slot: 'value', kind: 'figure', text: '$4B', refs: [] }],
          anchors: [{ beat: 'land', wordIndex: 1 }],
        }),
      async () => {
        await t.pool.query(
          `UPDATE playbook_move_versions SET variants = '["default"]'::jsonb WHERE id = $1`,
          [v1Id],
        );
      },
    );

    expect(res.a.ok).toBe(false);
    if (!res.a.ok) {
      expect(res.a.error).toBeInstanceOf(InvalidPlaybookInputError);
    }

    const uses = await t.pool.query(
      `SELECT id FROM playbook_move_uses WHERE move_version_id = $1`,
      [v1Id],
    );
    expect(uses.rows).toHaveLength(0);
  });
});

describe('Playbook API Postgres single-building-version and retry threadId invariants', () => {
  it('[REQ-playbook-017.S9] concurrent buildVersion calls on two idle versions of the same move never both enter building', async () => {
    const setup = makeService(t.db);
    const { move } = await setup.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r3-two-idle-${randomUUID().slice(0, 8)}`,
    });
    const v1Id = move.versions[0]!.id;
    const v2Id = `mv_${randomUUID()}`;
    await t.pool.query(
      `INSERT INTO playbook_move_versions
        (id, move_id, version_number, status, build_status, intent, evidence_types, slots, variants, beats)
       VALUES ($1, $2, 2, 'proposed', 'idle', 'Intent', '["magnitude"]'::jsonb, '[]'::jsonb, '["default"]'::jsonb, '[]'::jsonb)`,
      [v2Id, move.id],
    );

    const a = makeService(t.gatedDb);
    const b = makeService(t.db);

    // Hold A at its second locking statement (after its first FOR UPDATE + buildingRows check,
    // when beginBuildVersion locks the parent move) while B commits buildVersion(v2).
    const g1 = t.gate.arm();
    const aPromise = a.service.buildVersion({ versionId: v1Id }).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await g1.reached;
    const g2 = t.gate.arm();
    g1.release();
    await g2.reached;

    const bPromise = b.service.buildVersion({ versionId: v2Id }).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await t.settledOrBlocked(bPromise);
    g2.release();

    const [aResult, bResult] = await Promise.all([aPromise, bPromise]);
    t.gate.disarm();

    const building = await t.pool.query<{ id: string }>(
      `SELECT id FROM playbook_move_versions WHERE move_id = $1 AND build_status = 'building'`,
      [move.id],
    );

    // Exactly one of A or B may succeed; the loser MUST get PlaybookConflictError, and at most
    // one version of the move may be building (with only one start job enqueued).
    expect(Number(aResult.ok) + Number(bResult.ok)).toBe(1);
    const loser = aResult.ok ? bResult : aResult;
    expect(loser.ok).toBe(false);
    if (!loser.ok) {
      expect(loser.error).toBeInstanceOf(PlaybookConflictError);
    }
    expect(building.rows).toHaveLength(1);
    expect(a.startJobs.length + b.startJobs.length).toBe(1);
  });

  it('[REQ-playbook-020.S6] approveVersion after one retry targets the original checkpoint threadId (run1) and carries it on the resume job', async () => {
    const api = makeService(t.db);
    const { move, runId: run1 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r3-approve-1retry-${randomUUID().slice(0, 8)}`,
      startBuild: true,
    });
    const vId = move.versions[0]!.id;

    // run1 fails transiently at review
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run1]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed', failed_task = 'playbook.move.review', failed_error = 'Transient review error'
       WHERE id = $1`,
      [vId],
    );

    // Retry #1 creates run2 on thread run1
    const r1 = await api.service.retryMoveBuild({ versionId: vId });
    expect(r1.runId).not.toBe(run1);
    expect(api.retryJobs[0]?.threadId).toBe(run1);

    // run2 passes review and pauses at awaiting_approval (checkpoint still on thread run1)
    await t.pool.query(`UPDATE runs SET status = 'awaiting_approval' WHERE id = $1`, [r1.runId]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready',
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [vId],
    );

    // Owner approves -> resume job MUST carry runId = run2 AND threadId = run1
    await api.service.approveVersion({ versionId: vId });
    expect(api.resumeJobs).toHaveLength(1);
    expect(api.resumeJobs[0]?.runId).toBe(r1.runId);
    expect((api.resumeJobs[0] as Record<string, unknown>).threadId).toBe(run1);
  });

  it('[REQ-playbook-020.S7] second retryMoveBuild after a finalize failure still targets the original checkpoint threadId (run1), not run2', async () => {
    const api = makeService(t.db);
    const { move, runId: run1 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r3-2retry-fin-${randomUUID().slice(0, 8)}`,
      startBuild: true,
    });
    const vId = move.versions[0]!.id;

    // run1 fails at finalize after owner approved
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run1]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed',
           failed_task = 'playbook.move.finalize',
           failed_error = 'DB blip 1',
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [vId],
    );

    // Retry #1 -> run2 targeting thread run1
    const r1 = await api.service.retryMoveBuild({ versionId: vId });
    expect(r1.runId).not.toBe(run1);
    expect(api.retryJobs[0]?.threadId).toBe(run1);

    // run2 fails at finalize a second time
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [r1.runId]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed', failed_task = 'playbook.move.finalize', failed_error = 'DB blip 2'
       WHERE id = $1`,
      [vId],
    );

    // Retry #2 -> run3 MUST STILL target thread run1 (never run2)
    const r2 = await api.service.retryMoveBuild({ versionId: vId });
    expect(r2.runId).not.toBe(r1.runId);
    expect(api.retryJobs[1]?.threadId).toBe(run1);
  });

  it('[REQ-playbook-020.S8] approveVersion after two retries targets the original checkpoint threadId (run1) on both retry #2 and resume', async () => {
    const api = makeService(t.db);
    const { move, runId: run1 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r3-approve-2retry-${randomUUID().slice(0, 8)}`,
      startBuild: true,
    });
    const vId = move.versions[0]!.id;

    // run1 fails at review
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run1]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed', failed_task = 'playbook.move.review', failed_error = 'Error 1'
       WHERE id = $1`,
      [vId],
    );

    // Retry #1 -> run2
    const r1 = await api.service.retryMoveBuild({ versionId: vId });
    expect(api.retryJobs[0]?.threadId).toBe(run1);

    // run2 fails at review again
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [r1.runId]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed', failed_task = 'playbook.move.review', failed_error = 'Error 2'
       WHERE id = $1`,
      [vId],
    );

    // Retry #2 -> run3 MUST target thread run1
    const r2 = await api.service.retryMoveBuild({ versionId: vId });
    expect(api.retryJobs[1]?.threadId).toBe(run1);

    // run3 passes review and pauses at awaiting_approval
    await t.pool.query(`UPDATE runs SET status = 'awaiting_approval' WHERE id = $1`, [r2.runId]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready',
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [vId],
    );

    // Owner approves -> resume job MUST carry runId = run3 AND threadId = run1
    await api.service.approveVersion({ versionId: vId });
    expect(api.resumeJobs).toHaveLength(1);
    expect(api.resumeJobs[0]?.runId).toBe(r2.runId);
    expect((api.resumeJobs[0] as Record<string, unknown>).threadId).toBe(run1);
  });
});

describe('Playbook API Postgres fresh buildVersion threadId invariants', () => {
  it('[REQ-playbook-020.S9] fresh buildVersion on a failed version sets thread_id to the new build run so approveVersion targets run2, never stale run1', async () => {
    const api = makeService(t.db);
    const { move, runId: run1 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r4-fresh-build-approve-${randomUUID().slice(0, 8)}`,
      startBuild: true,
    });
    const vId = move.versions[0]!.id;

    // run1 fails (e.g. checklist exhausted where a fresh buildVersion is required)
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run1]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed',
           failed_task = 'playbook.move.review',
           failed_error = 'Checklist exhausted'
       WHERE id = $1`,
      [vId],
    );

    // Fresh buildVersion starts a NEW build run (run2) and MUST update thread_id = run2
    const { runId: run2 } = await api.service.buildVersion({ versionId: vId });
    expect(run2).not.toBe(run1);

    const afterBuild = await t.pool.query<{ active_run_id: string | null; thread_id: string | null }>(
      `SELECT active_run_id, thread_id FROM playbook_move_versions WHERE id = $1`,
      [vId],
    );
    expect(afterBuild.rows[0]?.active_run_id).toBe(run2);
    expect(afterBuild.rows[0]?.thread_id).toBe(run2);
    expect(afterBuild.rows[0]?.thread_id).not.toBe(run1);

    // run2 passes review and pauses at awaiting_approval on thread_id = run2
    await t.pool.query(`UPDATE runs SET status = 'awaiting_approval' WHERE id = $1`, [run2]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready',
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [vId],
    );

    // Owner approves -> resume job MUST target threadId = run2 (never stale run1)
    await api.service.approveVersion({ versionId: vId });
    expect(api.resumeJobs).toHaveLength(1);
    expect(api.resumeJobs[0]?.runId).toBe(run2);
    expect(api.resumeJobs[0]?.threadId).toBe(run2);
    expect(api.resumeJobs[0]?.threadId).not.toBe(run1);
  });

  it('[REQ-playbook-020.S10] retryMoveBuild after a fresh buildVersion on a failed version preserves the fresh build threadId (run2), and subsequent approveVersion also targets run2', async () => {
    const api = makeService(t.db);
    const { move, runId: run1 } = await api.service.createMove({
      ...BASE_CREATE_INPUT,
      key: `r4-fresh-build-retry-${randomUUID().slice(0, 8)}`,
      startBuild: true,
    });
    const vId = move.versions[0]!.id;

    // run1 fails at review
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run1]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed',
           failed_task = 'playbook.move.review',
           failed_error = 'Initial build failed'
       WHERE id = $1`,
      [vId],
    );

    // Fresh buildVersion starts run2 with new notes and MUST set thread_id = run2
    const { runId: run2 } = await api.service.buildVersion({
      versionId: vId,
      notes: 'Fresh build notes',
    });
    expect(run2).not.toBe(run1);

    // run2 fails transiently at review
    await t.pool.query(`UPDATE runs SET status = 'failed' WHERE id = $1`, [run2]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'failed',
           failed_task = 'playbook.move.review',
           failed_error = 'Transient review timeout on run2'
       WHERE id = $1`,
      [vId],
    );

    // Retry creates run3 and MUST keep thread_id = run2 (never stale run1 and never run3)
    const { runId: run3 } = await api.service.retryMoveBuild({ versionId: vId });
    expect(run3).not.toBe(run2);
    expect(run3).not.toBe(run1);
    expect(api.retryJobs).toHaveLength(1);
    expect(api.retryJobs[0]?.threadId).toBe(run2);
    expect(api.retryJobs[0]?.threadId).not.toBe(run1);
    expect(api.retryJobs[0]?.startInput?.ownerNotes).toBe('Fresh build notes');

    const afterRetry = await t.pool.query<{ active_run_id: string | null; thread_id: string | null }>(
      `SELECT active_run_id, thread_id FROM playbook_move_versions WHERE id = $1`,
      [vId],
    );
    expect(afterRetry.rows[0]?.active_run_id).toBe(run3);
    expect(afterRetry.rows[0]?.thread_id).toBe(run2);

    // run3 passes review and pauses at awaiting_approval on thread_id = run2
    await t.pool.query(`UPDATE runs SET status = 'awaiting_approval' WHERE id = $1`, [run3]);
    await t.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready',
           review_run = '{"passed":true,"rounds":[{"round":1,"allPassed":true,"checks":[]}]}'::jsonb
       WHERE id = $1`,
      [vId],
    );

    // Owner approves -> resume job MUST target runId = run3 AND threadId = run2 (never run1 or run3)
    await api.service.approveVersion({ versionId: vId });
    expect(api.resumeJobs).toHaveLength(1);
    expect(api.resumeJobs[0]?.runId).toBe(run3);
    expect(api.resumeJobs[0]?.threadId).toBe(run2);
    expect(api.resumeJobs[0]?.threadId).not.toBe(run1);
    expect(api.resumeJobs[0]?.threadId).not.toBe(run3);
  });
});
