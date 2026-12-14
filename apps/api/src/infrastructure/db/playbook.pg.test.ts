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
import { PlaybookConflictError } from '../../domain/playbook.js';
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
  options: { queueError?: string } = {},
) {
  const startJobs: Array<Omit<PlaybookMoveStartJobData, 'kind'>> = [];
  const resumeJobs: Array<Omit<PlaybookMoveResumeJobData, 'kind'>> = [];
  const retryJobs: Array<Omit<PlaybookMoveRetryJobData, 'kind'>> = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];

  const playbookJobQueue: PlaybookJobQueue = {
    enqueuePlaybookMoveStart: vi.fn(async (payload) => {
      if (options.queueError) throw new Error(options.queueError);
      startJobs.push(payload);
    }),
    enqueuePlaybookMoveResume: vi.fn(async (payload) => {
      if (options.queueError) throw new Error(options.queueError);
      resumeJobs.push(payload);
    }),
    enqueuePlaybookMoveRetry: vi.fn(async (payload) => {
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
  const evRes = await t.pool.query<{ seq: number; type: string }>(
    `SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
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
