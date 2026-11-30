import type {
  AgentEvent,
  PlaybookMoveResumeJobData,
  PlaybookMoveRetryJobData,
  PlaybookMoveStartJobData,
  RunControlMessage,
} from '@aio/agent-events';
import { describe, expect, it, vi } from 'vitest';
import {
  InvalidPlaybookInputError,
  PlaybookConflictError,
  type PlaybookMove,
  type PlaybookMoveUse,
  type PlaybookMoveVersion,
  type PlaybookMoveWithVersions,
} from '../domain/playbook.js';
import type {
  EventBus,
  PlaybookJobQueue,
  PlaybookRepository,
  RunRepository,
} from '../domain/ports.js';
import type { Run } from '../domain/run.js';
import { PlaybookService } from './playbook.service.js';

function createHarness() {
  const moves = new Map<string, PlaybookMove>();
  const versions = new Map<string, PlaybookMoveVersion>();
  const moveUses = new Map<string, PlaybookMoveUse>();
  const runs = new Map<string, Run>();
  const runEvents = new Map<string, AgentEvent[]>();
  const controlMessages: RunControlMessage[] = [];
  const startJobs: Array<Omit<PlaybookMoveStartJobData, 'kind'>> = [];
  const resumeJobs: Array<Omit<PlaybookMoveResumeJobData, 'kind'>> = [];
  const retryJobs: Array<Omit<PlaybookMoveRetryJobData, 'kind'>> = [];

  let entityCounter = 1;
  let runCounter = 1;
  let nowMs = Date.parse('2026-11-29T10:00:00.000Z');

  const playbookRepository: PlaybookRepository = {
    async listMovesWithVersions(): Promise<PlaybookMoveWithVersions[]> {
      return [...moves.values()].map((move) => ({
        move: { ...move },
        versions: [...versions.values()]
          .filter((v) => v.moveId === move.id)
          .sort((a, b) => b.versionNumber - a.versionNumber)
          .map((v) => ({ ...v })),
      }));
    },
    async findMoveById(moveId: string): Promise<PlaybookMoveWithVersions | null> {
      const move = moves.get(moveId);
      if (!move) return null;
      return {
        move: { ...move },
        versions: [...versions.values()]
          .filter((v) => v.moveId === move.id)
          .sort((a, b) => b.versionNumber - a.versionNumber)
          .map((v) => ({ ...v })),
      };
    },
    async findMoveByKey(key: string): Promise<PlaybookMoveWithVersions | null> {
      const move = [...moves.values()].find((m) => m.key === key);
      if (!move) return null;
      return this.findMoveById(move.id);
    },
    async findVersionById(versionId: string): Promise<PlaybookMoveVersion | null> {
      const v = versions.get(versionId);
      return v ? { ...v } : null;
    },
    async createMoveWithVersion(move: PlaybookMove, version: PlaybookMoveVersion): Promise<void> {
      moves.set(move.id, { ...move });
      versions.set(version.id, { ...version });
    },
    async createVersion(version: PlaybookMoveVersion): Promise<void> {
      versions.set(version.id, { ...version });
    },
    async updateVersion(version: PlaybookMoveVersion): Promise<void> {
      versions.set(version.id, { ...version });
    },
    async createMoveUse(use: PlaybookMoveUse): Promise<void> {
      moveUses.set(use.id, { ...use });
    },
    async listMoveUsesByVersion(versionId: string): Promise<PlaybookMoveUse[]> {
      return [...moveUses.values()]
        .filter((u) => u.moveVersionId === versionId)
        .map((u) => ({ ...u }));
    },
  };

  const runRepository: RunRepository = {
    async createRunWithEvent(run: Run, initialEvent: AgentEvent): Promise<void> {
      runs.set(run.id, { ...run });
      runEvents.set(run.id, [initialEvent]);
    },
    async findById(runId: string): Promise<Run | null> {
      return runs.get(runId) ?? null;
    },
    async listAll(): Promise<Run[]> {
      return [...runs.values()];
    },
    async listEventsAfter(runId: string, afterSeq?: number): Promise<AgentEvent[]> {
      const list = runEvents.get(runId) ?? [];
      return afterSeq === undefined ? [...list] : list.filter((e) => e.seq > afterSeq);
    },
    async checkHealth(): Promise<boolean> {
      return true;
    },
  };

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
    async publishEvent(): Promise<void> {},
    async publishControl(message: RunControlMessage): Promise<void> {
      controlMessages.push(message);
    },
    async subscribeRunEvents(): Promise<() => Promise<void>> {
      return async () => {};
    },
  };

  const service = new PlaybookService({
    playbookRepository,
    runRepository,
    playbookJobQueue,
    eventBus,
    entityIdGenerator: { nextId: () => `pb_${entityCounter++}` },
    idGenerator: {
      nextRunId: () => `run_pb_${runCounter++}`,
      nextTraceId: () => `trace_pb_${runCounter}`,
    },
    clock: {
      now: () => {
        nowMs += 1000;
        return new Date(nowMs);
      },
    },
  });

  return { service, moves, versions, runs, runEvents, startJobs, resumeJobs, retryJobs };
}

const SAMPLE_CREATE_INPUT = {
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

describe('PlaybookService scenario coverage', () => {
  it('[REQ-playbook-003.S3] disallowed lifecycle transitions return CONFLICT and blank revise notes return BAD_REQUEST', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;

    // Blank notes on reviseMove -> BAD_REQUEST
    await expect(h.service.reviseMove({ moveId: move.id, notes: '   ' })).rejects.toThrow(
      InvalidPlaybookInputError,
    );

    // Proposed + ready: buildVersion must fail with CONFLICT (never overwrite a paused run)
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      status: 'proposed',
      buildStatus: 'ready',
      activeRunId: 'run_paused',
      reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
    });
    await expect(h.service.buildVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );

    // Proposed + building: buildVersion and reviseMove must fail with CONFLICT
    h.versions.set(v1Id, { ...v1, status: 'proposed', buildStatus: 'building' });
    await expect(h.service.buildVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );
    await expect(
      h.service.reviseMove({ moveId: move.id, notes: 'Try again' }),
    ).rejects.toThrow(PlaybookConflictError);

    // Rejected: rejectVersion and buildVersion must fail with CONFLICT
    h.versions.set(v1Id, { ...v1, status: 'rejected', buildStatus: 'idle' });
    await expect(h.service.rejectVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );
    await expect(h.service.buildVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );

    expect(h.startJobs).toHaveLength(0);
    expect(h.versions.size).toBe(1);
  });

  it('[REQ-playbook-003.S5] buildVersion on idle or failed proposed version transitions to building and enqueues start', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;

    // From idle
    const builtFromIdle = await h.service.buildVersion({
      versionId: v1Id,
      notes: 'Focus on clean layout',
    });
    expect(builtFromIdle.runId).toBeTruthy();
    expect(builtFromIdle.version.buildStatus).toBe('building');
    expect(builtFromIdle.version.reviewRun).toBeNull();
    expect(builtFromIdle.version.failedTask).toBeNull();
    expect(builtFromIdle.version.failedError).toBeNull();
    expect(h.startJobs).toHaveLength(1);

    // From failed
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      status: 'proposed',
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Timeout',
      reviewRun: { passed: false, rounds: [{ round: 1, allPassed: false, checks: [] }] },
    });

    const builtFromFailed = await h.service.buildVersion({ versionId: v1Id });
    expect(builtFromFailed.version.buildStatus).toBe('building');
    expect(builtFromFailed.version.reviewRun).toBeNull();
    expect(builtFromFailed.version.failedTask).toBeNull();
    expect(builtFromFailed.version.failedError).toBeNull();
    expect(h.startJobs).toHaveLength(2);
  });

  it('[REQ-playbook-009.S4] seeded ready version without activeRunId approves directly without enqueueing resume', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      status: 'proposed',
      buildStatus: 'ready',
      activeRunId: null,
      reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
    });

    const out = await h.service.approveVersion({ versionId: v1Id });
    expect(out.ok).toBe(true);
    expect(out.runId).toBeNull();
    expect(out.status).toBe('approved');
    expect(h.versions.get(v1Id)?.status).toBe('approved');
    expect(h.resumeJobs).toHaveLength(0);
  });
});
