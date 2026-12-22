import {
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  type AgentEvent,
} from '@aio/agent-events';
import {
  FakeMoveBuilderModel,
  MOVE_DEFAULT_CHECKLIST,
  MemorySaver,
  type MoveReviewRunData,
  type MoveVersionDraft,
} from '@aio/domain-agent';
import type { Span, Tracer } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';
import {
  executePlaybookMoveJob,
  type EmitPlaybookMoveEventInput,
  type PlaybookMoveEventEmitter,
} from './playbook-move-handler.js';
import type { PlaybookMoveStorePort } from './playbook-move-store.js';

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

function createWorkerHarness() {
  const emitted: EmitPlaybookMoveEventInput[] = [];
  const ready: Array<{ versionId: string; draft: MoveVersionDraft; reviewRun: MoveReviewRunData }> =
    [];
  const approved: Array<{
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    note?: string;
  }> = [];
  const failures: Array<{
    versionId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: MoveReviewRunData | null;
  }> = [];
  const recordedSpans: Array<{ name: string; attributes: Record<string, unknown> }> = [];
  let seq = 1;

  const eventEmitter: PlaybookMoveEventEmitter = {
    emit: vi.fn(async (event) => {
      emitted.push(event);
      return {
        ...event,
        seq: seq++,
        ts: '2026-11-29T00:00:00.000Z',
      } as AgentEvent;
    }),
    findLatestTraceId: vi.fn(async () => 'trace_pb_1'),
  };

  const moveStore: PlaybookMoveStorePort = {
    saveDraft: vi.fn(async () => ({ wrote: true, event: null })),
    markReadyForApproval: vi.fn(async (input) => {
      ready.push(input);
      return { wrote: true, event: null };
    }),
    markApproved: vi.fn(async (input) => {
      approved.push(input);
      return { wrote: true, event: null };
    }),
    markFailed: vi.fn(async (input) => {
      failures.push(input);
      return { wrote: true, event: null };
    }),
    clearFailure: vi.fn(async () => {}),
    markCancelled: vi.fn(async () => ({ wrote: true, event: null })),
  };

  const tracer = {
    startActiveSpan(name: string, optionsOrFn: unknown, maybeFn?: unknown) {
      const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as (
        span: Span,
      ) => unknown;
      const attrs: Record<string, unknown> = {
        ...((typeof optionsOrFn === 'object' && optionsOrFn !== null && 'attributes' in optionsOrFn
          ? (optionsOrFn as { attributes?: Record<string, unknown> }).attributes
          : undefined) ?? {}),
      };
      const fakeSpan = {
        setAttribute(k: string, v: unknown) {
          attrs[k] = v;
          return this;
        },
        setAttributes(map: Record<string, unknown>) {
          Object.assign(attrs, map);
          return this;
        },
        setStatus() {
          return this;
        },
        recordException() {},
        end() {
          recordedSpans.push({ name, attributes: { ...attrs } });
        },
      } as unknown as Span;
      return fn(fakeSpan);
    },
  } as unknown as Tracer;

  return { emitted, ready, approved, failures, recordedSpans, eventEmitter, moveStore, tracer };
}

describe('worker playbook-move job execution', () => {
  it('[REQ-playbook-008.S1] persists failedTask=playbook.move.review and emits failed event when checklist exhausts maxRounds', async () => {
    const h = createWorkerHarness();
    const checkpointer = new MemorySaver();

    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_START_JOB,
        runId: 'run_pb_unapproved',
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
        traceId: 'trace_pb_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        moveStore: h.moveStore,
        modelPort: new FakeMoveBuilderModel({ alwaysFailChecklist: true }),
        tracer: h.tracer,
        workerId: 'worker_1',
      },
    );

    expect(h.failures).toHaveLength(1);
    expect(h.failures[0]?.failedTask).toBe('playbook.move.review');
    expect(h.failures[0]?.reviewRun?.passed).toBe(false);
    expect(h.emitted.some((e) => e.type === 'awaiting_approval')).toBe(false);
    expect(h.emitted).toContainEqual(
      expect.objectContaining({
        type: 'failed',
        failedTask: 'playbook.move.review',
      }),
    );
    expect(h.approved).toHaveLength(0);
  });

  it('[REQ-playbook-008.S3][REQ-playbook-009.S2] pauses at awaiting_approval and finalizes to approved on playbook-move:resume', async () => {
    const h = createWorkerHarness();
    const checkpointer = new MemorySaver();
    const model = new FakeMoveBuilderModel({ failRound1: false });

    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_START_JOB,
        runId: 'run_pb_approve',
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
        traceId: 'trace_pb_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        moveStore: h.moveStore,
        modelPort: model,
        tracer: h.tracer,
        workerId: 'worker_1',
      },
    );

    expect(h.ready).toHaveLength(1);
    expect(h.approved).toHaveLength(0);
    expect(h.emitted.some((e) => e.type === 'awaiting_approval')).toBe(true);

    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_RESUME_JOB,
        runId: 'run_pb_approve',
        moveId: 'move_1',
        versionId: 'mv_1',
        approved: true,
        note: 'Clean beats',
        traceId: 'trace_pb_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        moveStore: h.moveStore,
        modelPort: model,
        tracer: h.tracer,
        workerId: 'worker_1',
      },
    );

    expect(h.approved).toHaveLength(1);
    expect(h.emitted.some((e) => e.type === 'completed')).toBe(true);
  });

  it('[REQ-playbook-010.S2] records PII-safe OTel spans with IDs/task_name/round and omits raw notes and move text', async () => {
    const h = createWorkerHarness();
    const checkpointer = new MemorySaver();
    const sensitiveNote = 'Highlight the Q4 margin drop for SecretCorp';

    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_START_JOB,
        runId: 'run_pb_otel',
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'revise',
        ownerNotes: sensitiveNote,
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
        traceId: 'trace_pb_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        moveStore: h.moveStore,
        modelPort: new FakeMoveBuilderModel({ failRound1: false }),
        tracer: h.tracer,
        workerId: 'worker_1',
      },
    );

    expect(h.recordedSpans.length).toBeGreaterThan(0);
    const taskSpans = h.recordedSpans.filter((s) => 'aio.task_name' in s.attributes);
    expect(taskSpans.length).toBeGreaterThan(0);
    for (const span of taskSpans) {
      expect(span.attributes['aio.run_id']).toBe('run_pb_otel');
      expect(span.attributes['aio.move_id']).toBe('move_1');
      expect(span.attributes['aio.move_version_id']).toBe('mv_1');
      expect(typeof span.attributes['aio.task_name']).toBe('string');
      expect(typeof span.attributes['aio.round']).toBe('number');
    }

    const serialized = JSON.stringify(h.recordedSpans);
    expect(serialized).not.toContain('SecretCorp');
    expect(serialized).not.toContain(sensitiveNote);
    expect(serialized).not.toContain(BASE_SPEC.intent);
  });

  it('[REQ-playbook-011.S1] records failedTask on transient error and retries from checkpoint without re-running draft', async () => {
    const h = createWorkerHarness();
    const checkpointer = new MemorySaver();
    const model = new FakeMoveBuilderModel({
      failRound1: false,
      failTaskOnce: 'playbook.move.review',
      failErrorMessage: 'Model timeout',
    });

    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_START_JOB,
        runId: 'run_pb_retry',
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
        traceId: 'trace_pb_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        moveStore: h.moveStore,
        modelPort: model,
        tracer: h.tracer,
        workerId: 'worker_1',
      },
    );

    expect(h.failures).toHaveLength(1);
    expect(h.failures[0]?.failedTask).toBe('playbook.move.review');
    expect(model.draftCalls).toBe(1);

    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_RETRY_JOB,
        runId: 'run_pb_retry',
        moveId: 'move_1',
        versionId: 'mv_1',
        failedTask: 'playbook.move.review',
        retryCount: 1,
        traceId: 'trace_pb_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        moveStore: h.moveStore,
        modelPort: model,
        tracer: h.tracer,
        workerId: 'worker_1',
      },
    );

    expect(model.draftCalls).toBe(1);
    expect(h.ready).toHaveLength(1);
    expect(h.emitted.some((e) => e.type === 'awaiting_approval')).toBe(true);
  });

  it('[REQ-playbook-012] resumes a paused move version across a fresh worker instance sharing durable checkpointer', async () => {
    const sharedCheckpointer = new MemorySaver();

    // Worker instance 1 pauses at approval_gate
    const h1 = createWorkerHarness();
    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_START_JOB,
        runId: 'run_pb_restart',
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
        traceId: 'trace_pb_1',
      },
      {
        checkpointer: sharedCheckpointer,
        eventEmitter: h1.eventEmitter,
        moveStore: h1.moveStore,
        modelPort: new FakeMoveBuilderModel({ failRound1: false }),
        tracer: h1.tracer,
        workerId: 'worker_before_restart',
      },
    );
    expect(h1.emitted.some((e) => e.type === 'awaiting_approval')).toBe(true);

    // Worker instance 2 (fresh handler, fresh model, same checkpointer) resumes to approved
    const h2 = createWorkerHarness();
    await executePlaybookMoveJob(
      {
        kind: PLAYBOOK_MOVE_RESUME_JOB,
        runId: 'run_pb_restart',
        moveId: 'move_1',
        versionId: 'mv_1',
        approved: true,
        note: 'Approved after restart',
        traceId: 'trace_pb_1',
      },
      {
        checkpointer: sharedCheckpointer,
        eventEmitter: h2.eventEmitter,
        moveStore: h2.moveStore,
        modelPort: new FakeMoveBuilderModel({ failRound1: false }),
        tracer: h2.tracer,
        workerId: 'worker_after_restart',
      },
    );

    expect(h2.approved).toHaveLength(1);
    expect(h2.emitted.some((e) => e.type === 'completed')).toBe(true);
  });
});

function createStepDelayHarness() {
  const emitted: Array<{ event: EmitPlaybookMoveEventInput; at: number }> = [];
  let seq = 1;
  const eventEmitter: PlaybookMoveEventEmitter = {
    emit: vi.fn(async (event) => {
      emitted.push({ event, at: Date.now() });
      return { ...event, seq: seq++, ts: new Date().toISOString() } as AgentEvent;
    }),
  };
  const moveStore: PlaybookMoveStorePort = {
    saveDraft: vi.fn(async () => ({ wrote: true, event: null })),
    markReadyForApproval: vi.fn(async () => ({ wrote: true, event: null })),
    markApproved: vi.fn(async () => ({ wrote: true, event: null })),
    markFailed: vi.fn(async () => ({ wrote: true, event: null })),
    clearFailure: vi.fn(async () => {}),
    markCancelled: vi.fn(async () => ({ wrote: true, event: null })),
  };
  return { emitted, eventEmitter, moveStore };
}

const stepDelayJob = (runId: string) => ({
  kind: PLAYBOOK_MOVE_START_JOB,
  runId,
  moveId: 'move_1',
  versionId: 'mv_1',
  key: 'number-lands',
  name: 'Number Lands',
  versionNumber: 1,
  mode: 'create' as const,
  initialSpec: { ...BASE_SPEC, variants: ['default'] },
  checklist: [...MOVE_DEFAULT_CHECKLIST],
  maxRounds: 3,
  traceId: 'trace_delay',
});

describe('worker playbook-move step pacing', () => {
  it('pauses stepDelayMs after each emitted step so live progress is observable', async () => {
    const h = createStepDelayHarness();
    await executePlaybookMoveJob(stepDelayJob('run_delay'), {
      checkpointer: new MemorySaver(),
      eventEmitter: h.eventEmitter,
      moveStore: h.moveStore,
      modelPort: new FakeMoveBuilderModel({ failRound1: false }),
      workerId: 'worker_1',
      stepDelayMs: 40,
    });

    const steps = h.emitted.filter((e) => e.event.type === 'step');
    expect(steps.length).toBeGreaterThan(1);
    const awaiting = h.emitted.find((e) => e.event.type === 'awaiting_approval');
    expect(awaiting).toBeDefined();
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]!.at - steps[i - 1]!.at).toBeGreaterThanOrEqual(35);
    }
    expect(awaiting!.at - steps[steps.length - 1]!.at).toBeGreaterThanOrEqual(35);
  });

  it('does not delay when stepDelayMs is omitted', async () => {
    const h = createStepDelayHarness();
    const t0 = Date.now();
    await executePlaybookMoveJob(stepDelayJob('run_nodelay'), {
      checkpointer: new MemorySaver(),
      eventEmitter: h.eventEmitter,
      moveStore: h.moveStore,
      modelPort: new FakeMoveBuilderModel({ failRound1: false }),
      workerId: 'worker_1',
    });
    expect(h.emitted.some((e) => e.event.type === 'awaiting_approval')).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
