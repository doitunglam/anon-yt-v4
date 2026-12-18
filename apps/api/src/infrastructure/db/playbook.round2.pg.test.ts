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
} from '../../domain/playbook.js';
import type { EventBus, PlaybookJobQueue } from '../../domain/ports.js';
import { createTestDatabase, interleave, type TestDatabase } from '../../testing/pg-test-db.js';
import { DrizzlePlaybookRepository } from './drizzle-playbook.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';

// ROOT-FIX playbook round 2 red tests for API/DB defects:
// - D1: createMove({ startBuild: true }) & resolveSceneNeed (create) set building + active_run_id
//       in the same tx and run failQueuedRun cleanup on enqueue failure.
// - D2: retryMoveBuild creates a NEW queued run on the same thread, inherits committed startInput
//       inside the run-creating tx, and publishes events with their real committed seq.
// - D7: failed enqueue publishes only the actually committed event (never on approveVersion revert
//       or concurrently rejected run), with finally cleanup retry keeping the first real reason.
// - D9: concurrent delete maps to MoveNotFoundError / MoveVersionNotFoundError (not raw Error);
//       createMoveUse validates under the FOR SHARE lock.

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

describe('Playbook API round-2 root-fix red tests (D1, D2, D7, D9)', () => {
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
