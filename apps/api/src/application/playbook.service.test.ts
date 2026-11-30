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

  return {
    service,
    moves,
    versions,
    moveUses,
    runs,
    runEvents,
    controlMessages,
    startJobs,
    resumeJobs,
    retryJobs,
    eventBus,
  };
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
    expect(retried).toEqual({ runId: 'run_transient', failedTask: 'playbook.move.review' });
    const updated = h.versions.get(v1Id)!;
    expect(updated.buildStatus).toBe('building');
    expect(updated.failedTask).toBeNull();
    expect(updated.failedError).toBeNull();
    expect(updated.retryCount).toBe(1);
    expect(h.retryJobs).toHaveLength(1);
    expect(h.retryJobs[0]).toMatchObject({
      runId: 'run_transient',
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
