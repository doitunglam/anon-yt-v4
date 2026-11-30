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
  PlaybookMoveStartInput,
  PlaybookRepository,
  RunRepository,
} from '../domain/ports.js';
import type { Run } from '../domain/run.js';
import { PlaybookService } from './playbook.service.js';

// Internal type for run events with payload (used only in test harness)
type TestAgentEvent = AgentEvent & {
  payload?: Record<string, unknown>;
};

function createHarness() {
  const moves = new Map<string, PlaybookMove>();
  const versions = new Map<string, PlaybookMoveVersion>();
  const moveUses = new Map<string, PlaybookMoveUse>();
  const runs = new Map<string, Run>();
  const runEvents = new Map<string, TestAgentEvent[]>();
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
    async createMoveWithVersion(
      move: PlaybookMove,
      version: PlaybookMoveVersion,
      now: Date,
      run?: { runId: string; traceId: string; startInput: PlaybookMoveStartInput },
    ): Promise<{
      move: PlaybookMove;
      version: PlaybookMoveVersion;
      startInput?: PlaybookMoveStartInput;
      queuedEvent?: { runId: string; seq: 1; type: 'queued' };
    }> {
      moves.set(move.id, { ...move });
      versions.set(version.id, { ...version });
      if (run) {
        runs.set(run.runId, {
          id: run.runId,
          status: 'queued',
          prompt: `playbook-move:${move.key}:v${version.versionNumber}`,
          createdAt: now,
          updatedAt: now,
        });
        runEvents.set(run.runId, [
          {
            runId: run.runId,
            seq: 1,
            traceId: run.traceId,
            ts: now.toISOString(),
            type: 'queued',
            payload: { startInput: run.startInput },
          },
        ]);
        return { move, version, startInput: run.startInput, queuedEvent: { runId: run.runId, seq: 1, type: 'queued' } };
      }
      return { move, version };
    },
    async beginBuildVersion(
      versionId: string,
      intent: { runId: string; traceId: string; notes?: string; startInput: PlaybookMoveStartInput },
      now: Date,
    ): Promise<{ move: PlaybookMove; version: PlaybookMoveVersion; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
      const version = versions.get(versionId);
      if (!version) throw new Error('Move version not found');
      if (version.status !== 'proposed') throw new Error('Only proposed move versions can be built');
      if (version.buildStatus !== 'idle' && version.buildStatus !== 'failed') throw new Error('Move version must be idle or failed to build');

      // Check no other version of this move is building
      for (const v of versions.values()) {
        if (v.moveId === version.moveId && v.buildStatus === 'building') {
          throw new Error('Another version of this move is already building');
        }
      }

      const updatedVersion: PlaybookMoveVersion = {
        ...version,
        buildStatus: 'building',
        reviewRun: null,
        activeRunId: intent.runId,
        failedTask: null,
        failedError: null,
        notes: intent.notes ?? version.notes,
        updatedAt: now,
      };
      versions.set(versionId, updatedVersion);

      runs.set(intent.runId, {
        id: intent.runId,
        status: 'queued',
        prompt: `playbook-move:${version.moveId}:v${version.versionNumber}`,
        createdAt: now,
        updatedAt: now,
      });
      runEvents.set(intent.runId, [
        {
          runId: intent.runId,
          seq: 1,
          traceId: intent.traceId,
          ts: now.toISOString(),
          type: 'queued',
          payload: { startInput: intent.startInput },
        },
      ]);

      const move = moves.get(version.moveId)!;
      return { move, version: updatedVersion, startInput: intent.startInput, queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' } };
    },
    async beginReviseMove(
      moveId: string,
      intent: { versionId: string; runId: string; traceId: string; notes: string; startInput: PlaybookMoveStartInput },
      now: Date,
    ): Promise<{ move: PlaybookMove; version: PlaybookMoveVersion; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
      const move = moves.get(moveId);
      if (!move) throw new Error('Move not found');

      // Check no version is building
      for (const v of versions.values()) {
        if (v.moveId === moveId && v.buildStatus === 'building') {
          throw new Error('A version of this move is already building');
        }
      }

      // Get latest version
      const moveVersions = [...versions.values()].filter((v) => v.moveId === moveId);
      if (moveVersions.length === 0) throw new Error('Move has no versions to revise');
      const baseVersion = moveVersions.sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
      const nextVersionNumber = baseVersion.versionNumber + 1;

      const newVersion: PlaybookMoveVersion = {
        id: intent.versionId,
        moveId,
        versionNumber: nextVersionNumber,
        status: 'proposed',
        buildStatus: 'building',
        intent: baseVersion.intent,
        evidenceTypes: [...baseVersion.evidenceTypes],
        useWhen: baseVersion.useWhen,
        avoidWhen: baseVersion.avoidWhen,
        carries: baseVersion.carries,
        family: baseVersion.family,
        slots: baseVersion.slots.map((s) => ({ ...s })),
        variants: [...baseVersion.variants],
        beats: baseVersion.beats.map((b) => ({ ...b })),
        sample: null,
        reviewRun: null,
        notes: intent.notes,
        activeRunId: intent.runId,
        retryCount: 0,
        failedTask: null,
        failedError: null,
        createdAt: now,
        updatedAt: now,
      };
      versions.set(newVersion.id, newVersion);

      runs.set(intent.runId, {
        id: intent.runId,
        status: 'queued',
        prompt: `playbook-move:${move.key}:v${nextVersionNumber}`,
        createdAt: now,
        updatedAt: now,
      });
      runEvents.set(intent.runId, [
        {
          runId: intent.runId,
          seq: 1,
          traceId: intent.traceId,
          ts: now.toISOString(),
          type: 'queued',
          payload: { startInput: intent.startInput },
        },
      ]);

      return { move, version: newVersion, startInput: intent.startInput, queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' } };
    },
    async approveVersion(
      versionId: string,
      now: Date,
    ): Promise<{ version: PlaybookMoveVersion; runId: string | null; threadId: string | null }> {
      const version = versions.get(versionId);
      if (!version) throw new Error('Move version not found');
      if (version.status !== 'proposed') throw new Error('Only proposed move versions can be approved');
      if (version.buildStatus !== 'ready') throw new Error('Move version must be ready before approval');
      if (!version.reviewRun || !version.reviewRun.passed) throw new Error('Move version must pass the checklist before approval');

      if (version.activeRunId) {
        const run = runs.get(version.activeRunId);
        if (!run || run.status !== 'awaiting_approval') {
          throw new Error('No paused run to approve for this version');
        }
        const updatedVersion: PlaybookMoveVersion = {
          ...version,
          buildStatus: 'building',
          failedTask: null,
          failedError: null,
          updatedAt: now,
        };
        versions.set(versionId, updatedVersion);
        return { version: updatedVersion, runId: version.activeRunId, threadId: version.activeRunId };
      }

      const updatedVersion: PlaybookMoveVersion = {
        ...version,
        status: 'approved',
        buildStatus: 'ready',
        failedTask: null,
        failedError: null,
        updatedAt: now,
      };
      versions.set(versionId, updatedVersion);
      return { version: updatedVersion, runId: null, threadId: null };
    },
    async rejectVersion(
      versionId: string,
      intent: { note?: string },
      now: Date,
    ): Promise<{ version: PlaybookMoveVersion; cancelledEvent: { runId: string; seq: number; type: 'cancelled' } | null }> {
      const version = versions.get(versionId);
      if (!version) throw new Error('Move version not found');
      if (version.status !== 'proposed') throw new Error('Only proposed move versions can be rejected');

      let cancelledEvent: { runId: string; seq: number; type: 'cancelled' } | null = null;

      if (version.activeRunId) {
        const run = runs.get(version.activeRunId);
        if (run && !['completed', 'failed', 'cancelled'].includes(run.status)) {
          run.status = 'cancelled';
          run.updatedAt = now;
          runs.set(version.activeRunId, run);
          const seq = (runEvents.get(version.activeRunId)?.length ?? 0) + 1;
          const cancelled: AgentEvent = {
            runId: version.activeRunId,
            seq,
            traceId: 'trace',
            ts: now.toISOString(),
            type: 'cancelled',
            reason: intent.note ?? 'Move version rejected by owner',
          };
          const events = runEvents.get(version.activeRunId) ?? [];
          events.push(cancelled);
          runEvents.set(version.activeRunId, events);
          cancelledEvent = { runId: version.activeRunId, seq, type: 'cancelled' };
        }
      }

      const updatedVersion: PlaybookMoveVersion = {
        ...version,
        status: 'rejected',
        buildStatus: 'idle',
        failedTask: null,
        failedError: null,
        notes: intent.note ?? version.notes,
        updatedAt: now,
      };
      versions.set(versionId, updatedVersion);
      return { version: updatedVersion, cancelledEvent };
    },
    async beginRetryMoveBuild(
      versionId: string,
      intent: { runId: string; traceId: string; startInput: PlaybookMoveStartInput },
      now: Date,
    ): Promise<{ version: PlaybookMoveVersion; failedTask: string; threadId: string; retryCount: number; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
      const version = versions.get(versionId);
      if (!version) throw new Error('Move version not found');
      if (version.status !== 'proposed') throw new Error('Only proposed move versions can be retried');
      if (version.buildStatus !== 'failed') throw new Error('Move version is not in a failed state');
      if (!version.activeRunId || !version.failedTask) throw new Error('Move version has no failed task to retry');

      const checklistExhausted =
        version.failedTask === 'playbook.move.review' &&
        version.reviewRun !== null &&
        version.reviewRun.passed === false &&
        version.reviewRun.rounds.length > 0;
      if (checklistExhausted) {
        throw new Error('Checklist exhausted after review rounds; revise the move with notes instead of retrying');
      }

      const nextRetryCount = version.retryCount + 1;
      const threadId = version.activeRunId;

      const updatedVersion: PlaybookMoveVersion = {
        ...version,
        buildStatus: 'building',
        failedTask: null,
        failedError: null,
        retryCount: nextRetryCount,
        activeRunId: intent.runId,
        updatedAt: now,
      };
      versions.set(versionId, updatedVersion);

      runs.set(intent.runId, {
        id: intent.runId,
        status: 'queued',
        prompt: `playbook-move:retry`,
        createdAt: now,
        updatedAt: now,
      });
      runEvents.set(intent.runId, [
        {
          runId: intent.runId,
          seq: 1,
          traceId: intent.traceId,
          ts: now.toISOString(),
          type: 'queued',
          payload: { startInput: intent.startInput },
        },
      ]);

      return {
        version: updatedVersion,
        failedTask: version.failedTask,
        threadId,
        retryCount: nextRetryCount,
        startInput: intent.startInput,
        queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' },
      };
    },
    async failQueuedRun(
      versionId: string,
      runId: string,
      failedTask: string,
      failedError: string,
      now: Date,
    ): Promise<{ runId: string; seq: number; type: 'failed' } | null> {
      const version = versions.get(versionId);
      if (!version || version.activeRunId !== runId || version.buildStatus !== 'building') {
        return null;
      }
      const run = runs.get(runId);
      if (!run || ['completed', 'failed', 'cancelled'].includes(run.status)) {
        return null;
      }

      const seq = (runEvents.get(runId)?.length ?? 0) + 1;
      const failed: AgentEvent = {
        runId,
        seq,
        traceId: 'trace',
        ts: now.toISOString(),
        type: 'failed',
        error: failedError,
        failedTask,
      };
      const events = runEvents.get(runId) ?? [];
      events.push(failed);
      runEvents.set(runId, events);

      run.status = 'failed';
      run.updatedAt = now;
      runs.set(runId, run);

      const updatedVersion: PlaybookMoveVersion = {
        ...version,
        buildStatus: 'failed',
        failedTask,
        failedError,
        updatedAt: now,
      };
      versions.set(versionId, updatedVersion);

      return { runId, seq, type: 'failed' };
    },
    async revertApprove(
      versionId: string,
      runId: string,
      now: Date,
    ): Promise<void> {
      const version = versions.get(versionId);
      if (!version || version.activeRunId !== runId || version.buildStatus !== 'building') {
        return;
      }
      const updatedVersion: PlaybookMoveVersion = {
        ...version,
        buildStatus: 'ready',
        updatedAt: now,
      };
      versions.set(versionId, updatedVersion);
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
    async getQueuedEventPayload(runId: string): Promise<Record<string, unknown> | null> {
      const events = runEvents.get(runId) ?? [];
      const queued = events.find((e) => e.type === 'queued' && e.seq === 1);
      return queued?.payload ?? null;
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
