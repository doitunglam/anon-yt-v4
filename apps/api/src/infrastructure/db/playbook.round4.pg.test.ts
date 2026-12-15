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

describe('Playbook round-4 Postgres red tests (D14: fresh buildVersion starts a new checkpoint thread)', () => {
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
