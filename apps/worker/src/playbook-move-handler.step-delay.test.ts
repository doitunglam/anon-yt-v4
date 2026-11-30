import { PLAYBOOK_MOVE_START_JOB, type AgentEvent } from '@aio/agent-events';
import { FakeMoveBuilderModel, MOVE_DEFAULT_CHECKLIST, MemorySaver } from '@aio/domain-agent';
import { describe, expect, it, vi } from 'vitest';
import {
  executePlaybookMoveJob,
  type EmitPlaybookMoveEventInput,
  type PlaybookMoveEventEmitter,
} from './playbook-move-handler.js';
import type { PlaybookMoveStorePort } from './playbook-move-store.js';

const SPEC = {
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude' as const],
  useWhen: 'One figure carries the beat.',
  avoidWhen: 'Comparing multiple figures.',
  carries: 'graphic' as const,
  family: 'document' as const,
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [
    { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.5 },
  ],
};

function harness() {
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

const job = (runId: string) => ({
  kind: PLAYBOOK_MOVE_START_JOB,
  runId,
  moveId: 'move_1',
  versionId: 'mv_1',
  key: 'number-lands',
  name: 'Number Lands',
  versionNumber: 1,
  mode: 'create' as const,
  initialSpec: SPEC,
  checklist: [...MOVE_DEFAULT_CHECKLIST],
  maxRounds: 3,
  traceId: 'trace_delay',
});

describe('worker playbook-move step pacing', () => {
  it('pauses stepDelayMs after each emitted step so live progress is observable', async () => {
    const h = harness();
    await executePlaybookMoveJob(job('run_delay'), {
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
    const h = harness();
    const t0 = Date.now();
    await executePlaybookMoveJob(job('run_nodelay'), {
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
