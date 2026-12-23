import type {
  AgentEvent,
  PlaybookMoveResumeJobData,
  PlaybookMoveRetryJobData,
  PlaybookMoveStartJobData,
  QueuedEvent,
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
import { InMemoryProductionSettingsRepository } from '../testing/in-memory-episodes.js';

function createHarness() {
  const moves = new Map<string, PlaybookMove>();
  const versions = new Map<string, PlaybookMoveVersion>();
  const moveUses = new Map<string, PlaybookMoveUse>();
  const runs = new Map<string, Run>();
  const runEvents = new Map<string, AgentEvent[]>();
  const subscribers = new Map<string, Set<(event: AgentEvent) => void>>();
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
      // Check duplicate key
      for (const m of moves.values()) {
        if (m.key === move.key) {
          throw new PlaybookConflictError(`Move with key "${move.key}" already exists`);
        }
      }
      const versionToStore = run ? { ...version, buildStatus: 'building' as const, activeRunId: run.runId } : version;
      moves.set(move.id, { ...move });
      versions.set(version.id, versionToStore);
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
          } as QueuedEvent,
        ]);
        return { move, version: versionToStore, startInput: run.startInput, queuedEvent: { runId: run.runId, seq: 1, type: 'queued' } };
      }
      return { move, version: versionToStore };
    },
    async beginBuildVersion(
      versionId: string,
      intent: { runId: string; traceId: string; notes?: string; startInput: PlaybookMoveStartInput },
      now: Date,
    ): Promise<{ move: PlaybookMove; version: PlaybookMoveVersion; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
      const version = versions.get(versionId);
      if (!version) throw new Error('Move version not found');
      if (version.status !== 'proposed') throw new PlaybookConflictError('Only proposed move versions can be built');
      if (version.buildStatus !== 'idle' && version.buildStatus !== 'failed') throw new PlaybookConflictError('Move version must be idle or failed to build');

      // Check no other version of this move is building
      for (const v of versions.values()) {
        if (v.moveId === version.moveId && v.buildStatus === 'building') {
          throw new PlaybookConflictError('A version of this move is already building');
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
        } as QueuedEvent,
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
          throw new PlaybookConflictError('A version of this move is already building');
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
        } as QueuedEvent,
      ]);

      return { move, version: newVersion, startInput: intent.startInput, queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' } };
    },
    async approveVersion(
      versionId: string,
      now: Date,
    ): Promise<{ version: PlaybookMoveVersion; runId: string | null; threadId: string | null }> {
      const version = versions.get(versionId);
      if (!version) throw new Error('Move version not found');
      if (version.status !== 'proposed') throw new PlaybookConflictError('Only proposed move versions can be approved');
      if (version.buildStatus !== 'ready') throw new PlaybookConflictError('Move version must be ready before approval');
      if (!version.reviewRun || !version.reviewRun.passed) throw new PlaybookConflictError('Move version must pass the checklist before approval');

      if (version.activeRunId) {
        let run = runs.get(version.activeRunId);
        if (!run) {
          // Test double: the version references a paused run this harness never created
          // (unit tests set activeRunId directly). Materialize it as awaiting_approval;
          // the real repository's run assertion is covered by playbook.pg.test.ts.
          run = {
            id: version.activeRunId,
            status: 'awaiting_approval',
            prompt: 'playbook-move:test',
            createdAt: now,
            updatedAt: now,
          };
          runs.set(version.activeRunId, run);
        }
        if (run.status !== 'awaiting_approval') {
          throw new PlaybookConflictError('No paused run to approve for this version');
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
      if (version.status !== 'proposed') throw new PlaybookConflictError('Only proposed move versions can be rejected');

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
      if (version.status !== 'proposed') throw new PlaybookConflictError('Only proposed move versions can be retried');
      if (version.buildStatus !== 'failed') throw new PlaybookConflictError('Move version is not in a failed state');
      if (!version.activeRunId || !version.failedTask) throw new PlaybookConflictError('Move version has no failed task to retry');

      const checklistExhausted =
        version.failedTask === 'playbook.move.review' &&
        version.reviewRun !== null &&
        version.reviewRun.passed === false &&
        version.reviewRun.rounds.length > 0;
      if (checklistExhausted) {
        throw new PlaybookConflictError('Checklist exhausted after review rounds; revise the move with notes instead of retrying');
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
        } as QueuedEvent,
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
      const list = runEvents.get(run.id) ?? [];
      list.push(initialEvent);
      runEvents.set(run.id, list);
    },
    async findById(runId: string): Promise<Run | null> {
      return runs.get(runId) ?? null;
    },
    async listAll(): Promise<Run[]> {
      return [...runs.values()];
    },
    async listEventsAfter(runId: string, afterSeq?: number): Promise<AgentEvent[]> {
      const list = runEvents.get(runId) ?? [];
      if (afterSeq === undefined) return [...list];
      return list.filter((e) => e.seq > afterSeq);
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
    async publishEvent(event: AgentEvent): Promise<void> {
      const list = runEvents.get(event.runId) ?? [];
      if (!list.some((e) => e.seq === event.seq)) {
        list.push(event);
        runEvents.set(event.runId, list);
      }
      const subs = subscribers.get(event.runId);
      if (subs) {
        for (const fn of subs) fn(event);
      }
    },
    async publishControl(message: RunControlMessage): Promise<void> {
      controlMessages.push(message);
    },
    async subscribeRunEvents(
      runId: string,
      onEvent: (event: AgentEvent) => void,
    ): Promise<() => Promise<void>> {
      let subs = subscribers.get(runId);
      if (!subs) {
        subs = new Set();
        subscribers.set(runId, subs);
      }
      subs.add(onEvent);
      return async () => {
        subs?.delete(onEvent);
      };
    },
  };

  const service = new PlaybookService({
    productionSettingsRepository: new InMemoryProductionSettingsRepository(),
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

  return { service, moves, versions, runs, runEvents, startJobs, resumeJobs, retryJobs, eventBus };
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

describe('PlaybookService', () => {
  it('[REQ-playbook-001.S1][REQ-playbook-001.S3] creates global move with v1 proposed, rejects duplicate key, and lists active cards', async () => {
    const h = createHarness();

    const created = await h.service.createMove(SAMPLE_CREATE_INPUT);
    expect(created.runId).toBeNull();
    expect(created.move.key).toBe('number-lands');
    expect(created.move.versions).toHaveLength(1);
    expect(created.move.versions[0]?.versionNumber).toBe(1);
    expect(created.move.versions[0]?.status).toBe('proposed');
    expect(created.move.versions[0]?.buildStatus).toBe('idle');

    const cards = await h.service.listMoves();
    expect(cards).toHaveLength(1);
    expect(cards[0]?.key).toBe('number-lands');

    await expect(h.service.createMove(SAMPLE_CREATE_INPUT)).rejects.toThrow(PlaybookConflictError);

    const fetched = await h.service.getMove({ moveId: created.move.id });
    expect(fetched.id).toBe(created.move.id);
    expect(fetched.versions).toHaveLength(1);
  });

  it('[REQ-playbook-003.S1] enforces approved-version immutability, allows rejecting proposed, and creates clean v(n+1) on reviseMove', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      status: 'approved',
      buildStatus: 'ready',
      sample: {
        narrationText: 'Revenue reached four billion.',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$4B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 2 }],
      },
      reviewRun: { passed: true, rounds: [] },
    });

    // Approved version cannot be rejected or rebuilt
    await expect(h.service.rejectVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );
    await expect(h.service.buildVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );

    // Revise creates clean v2 proposed + building and enqueues playbook-move:start
    const revised = await h.service.reviseMove({
      moveId: move.id,
      notes: 'Add a compact variant',
    });
    expect(revised.version.versionNumber).toBe(2);
    expect(revised.version.status).toBe('proposed');
    expect(revised.version.buildStatus).toBe('building');
    expect(revised.version.notes).toBe('Add a compact variant');
    expect(revised.version.sample).toBeNull();
    expect(revised.version.reviewRun).toBeNull();
    expect(h.startJobs).toHaveLength(1);
    expect(h.startJobs[0]?.versionId).toBe(revised.version.id);
    expect(h.startJobs[0]?.mode).toBe('revise');

    // Rejecting v2 does not affect v1
    const v2 = h.versions.get(revised.version.id)!;
    h.versions.set(v2.id, { ...v2, buildStatus: 'ready' });
    const rejected = await h.service.rejectVersion({ versionId: v2.id, note: 'Too busy' });
    expect(rejected.ok).toBe(true);
    expect(rejected.version.status).toBe('rejected');
    expect(h.versions.get(v1Id)?.status).toBe('approved');
  });

  it('[REQ-playbook-004.S1][REQ-playbook-004.S2] persists validated MoveUse pinned to v1, survives reviseMove to v2, and rejects invalid uses', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, { ...v1, status: 'approved', buildStatus: 'ready' });

    const use = await h.service.createMoveUse({
      moveVersionId: v1Id,
      cutRef: 'cut_01',
      variant: 'default',
      fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: ['F1'] }],
      anchors: [{ beat: 'land', wordIndex: 4 }],
    });
    expect(use.moveVersionId).toBe(v1Id);

    // Revise to v2 — use remains pinned to v1
    await h.service.reviseMove({ moveId: move.id, notes: 'Refine pacing' });
    const uses = await h.service.listMoveUses({ versionId: v1Id });
    expect(uses).toHaveLength(1);
    expect(uses[0]?.cutRef).toBe('cut_01');

    // Invalid variant rejected
    await expect(
      h.service.createMoveUse({
        moveVersionId: v1Id,
        cutRef: 'cut_02',
        variant: 'unknown',
        fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).rejects.toThrow(InvalidPlaybookInputError);
  });

  it('[REQ-playbook-005.S1] resolveSceneNeed pulls matching approved move over proposed without enqueueing jobs', async () => {
    const h = createHarness();
    const prop = await h.service.createMove({
      ...SAMPLE_CREATE_INPUT,
      key: 'alpha-figure',
      name: 'Alpha Figure',
    });
    const appr = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const apprV1 = h.versions.get(appr.move.versions[0]!.id)!;
    h.versions.set(apprV1.id, { ...apprV1, status: 'approved', buildStatus: 'ready' });

    const result = await h.service.resolveSceneNeed({
      intent: 'Land the quarterly revenue figure on screen',
      feel: 'impact',
      evidence: 'magnitude',
      materialKinds: ['figure', 'phrase'],
    });
    expect(result.outcome).toBe('pulled');
    if (result.outcome === 'pulled') {
      expect(result.matchedVersionId).toBe(apprV1.id);
      expect(result.suggestedVariant).toBe('default');
      expect(result.candidates.length).toBe(2);
    }
    expect(h.startJobs).toHaveLength(0);
    expect(h.moves.size).toBe(2);
    void prop;
  });

  it('[REQ-playbook-006.S1] resolveSceneNeed creates a general proposed move (no digits) with buildStatus=building and enqueues start', async () => {
    const h = createHarness();
    const result = await h.service.resolveSceneNeed({
      intent: 'Show how cash flows through subsidiaries in 2024 for Acme Corp',
      feel: 'clarity',
      evidence: 'mechanism',
      materialKinds: ['series', 'phrase'],
    });
    expect(result.outcome).toBe('created');
    if (result.outcome === 'created') {
      expect(result.runId).toBeTruthy();
      expect(result.move.name).not.toMatch(/\d/);
      expect(result.version.versionNumber).toBe(1);
      expect(result.version.status).toBe('proposed');
      expect(result.version.buildStatus).toBe('building');
    }
    expect(h.startJobs).toHaveLength(1);
    expect(h.startJobs[0]?.mode).toBe('create');
  });

  it('[REQ-playbook-008.S2] approveVersion fails with CONFLICT when checklist did not pass', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      status: 'proposed',
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      reviewRun: { passed: false, rounds: [{ round: 1, allPassed: false, checks: [] }] },
    });

    await expect(h.service.approveVersion({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );
  });

  it('[REQ-playbook-009.S1] approveVersion transitions buildStatus to building at enqueue time and enqueues playbook-move:resume', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      status: 'proposed',
      buildStatus: 'ready',
      activeRunId: 'run_paused_1',
      reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
    });

    const out = await h.service.approveVersion({ versionId: v1Id, note: 'Clean beats' });
    expect(out.ok).toBe(true);
    expect(out.runId).toBe('run_paused_1');
    expect(h.versions.get(v1Id)?.buildStatus).toBe('building');
    expect(h.resumeJobs).toHaveLength(1);
    expect(h.resumeJobs[0]).toMatchObject({
      runId: 'run_paused_1',
      versionId: v1Id,
      approved: true,
      note: 'Clean beats',
    });
  });

  it('[REQ-playbook-010.S1] streamMoveEvents resumes from afterSeq and does not close on historical failed event while buildStatus is building', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;
    h.versions.set(v1Id, {
      ...v1,
      buildStatus: 'building',
      activeRunId: 'run_retry_sse',
    });

    h.runEvents.set('run_retry_sse', [
      { type: 'queued', runId: 'run_retry_sse', seq: 1, traceId: 't1', ts: '2026-11-29T10:00:01Z' },
      {
        type: 'step',
        runId: 'run_retry_sse',
        seq: 2,
        traceId: 't1',
        ts: '2026-11-29T10:00:02Z',
        node: 'playbook.move.draft',
      },
      {
        type: 'failed',
        runId: 'run_retry_sse',
        seq: 3,
        traceId: 't1',
        ts: '2026-11-29T10:00:03Z',
        error: 'Transient timeout',
        failedTask: 'playbook.move.review',
      },
    ]);

    const received: AgentEvent[] = [];
    const controller = new AbortController();
    const consumer = (async () => {
      for await (const ev of h.service.streamMoveEvents(
        { versionId: v1Id, afterSeq: 1 },
        controller.signal,
      )) {
        received.push(ev);
      }
    })();

    // Allow replay to finish and live subscription to attach
    await new Promise((r) => setTimeout(r, 20));
    await h.eventBus.publishEvent({
      type: 'step',
      runId: 'run_retry_sse',
      seq: 4,
      traceId: 't1',
      ts: '2026-11-29T10:00:04Z',
      node: 'playbook.move.review',
    });
    await h.eventBus.publishEvent({
      type: 'awaiting_approval',
      runId: 'run_retry_sse',
      seq: 5,
      traceId: 't1',
      ts: '2026-11-29T10:00:05Z',
      prompt: 'Approve move v1',
    });

    await consumer;
    expect(received.map((e) => e.seq)).toEqual([2, 3, 4, 5]);
    expect(received.at(-1)?.type).toBe('awaiting_approval');
  });

  it('[REQ-playbook-011.S2] retryMoveBuild transitions buildStatus to building, increments retryCount, enqueues retry, and blocks checklist-exhausted retries', async () => {
    const h = createHarness();
    const { move } = await h.service.createMove(SAMPLE_CREATE_INPUT);
    const v1Id = move.versions[0]!.id;
    const v1 = h.versions.get(v1Id)!;

    // Transient failure -> retry succeeds
    h.versions.set(v1Id, {
      ...v1,
      buildStatus: 'failed',
      activeRunId: 'run_transient',
      failedTask: 'playbook.move.review',
      failedError: 'Model timeout',
      retryCount: 0,
      reviewRun: null,
    });

    const retried = await h.service.retryMoveBuild({ versionId: v1Id });
    // REQ-playbook-019 M2: a Retry is a NEW run on the same thread, so it is never the terminal
    // failed run that the version pointed at (design.md → beginRetryMoveBuild).
    expect(retried.failedTask).toBe('playbook.move.review');
    expect(retried.runId).not.toBe('run_transient');
    const retryRunId = retried.runId;
    const updated = h.versions.get(v1Id)!;
    expect(updated.buildStatus).toBe('building');
    expect(updated.failedTask).toBeNull();
    expect(updated.failedError).toBeNull();
    expect(updated.retryCount).toBe(1);
    expect(h.retryJobs).toHaveLength(1);
    expect(h.retryJobs[0]).toMatchObject({
      runId: retryRunId,
      threadId: 'run_transient',
      versionId: v1Id,
      failedTask: 'playbook.move.review',
      retryCount: 1,
    });

    // Checklist-exhausted failure -> CONFLICT
    h.versions.set(v1Id, {
      ...updated,
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Checklist exhausted',
      reviewRun: {
        passed: false,
        rounds: [
          { round: 1, allPassed: false, checks: [] },
          { round: 2, allPassed: false, checks: [] },
          { round: 3, allPassed: false, checks: [] },
        ],
      },
    });
    await expect(h.service.retryMoveBuild({ versionId: v1Id })).rejects.toThrow(
      PlaybookConflictError,
    );
  });
});
