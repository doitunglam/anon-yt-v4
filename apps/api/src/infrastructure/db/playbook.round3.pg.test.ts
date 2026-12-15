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
import { createTestDatabase, type TestDatabase } from '../../testing/pg-test-db.js';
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

function makeService(db: TestDatabase['db']) {
  const startJobs: Array<Omit<PlaybookMoveStartJobData, 'kind'>> = [];
  const resumeJobs: Array<Omit<PlaybookMoveResumeJobData, 'kind'>> = [];
  const retryJobs: Array<Omit<PlaybookMoveRetryJobData, 'kind'>> = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];

  const playbookJobQueue: PlaybookJobQueue = {
    enqueuePlaybookMoveStart: vi.fn(async (payload) => {
      startJobs.push(payload);
    }),
    enqueuePlaybookMoveResume: vi.fn(async (payload) => {
      resumeJobs.push(payload);
    }),
    enqueuePlaybookMoveRetry: vi.fn(async (payload) => {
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

describe('Playbook round-3 Postgres red tests (D11, D12, D13)', () => {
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
