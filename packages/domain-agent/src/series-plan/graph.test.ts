import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  Command,
  FakeSeriesPlannerModel,
  INTERRUPT,
  MemorySaver,
  SERIES_PLAN_DEFAULT_CHECKLIST,
  SERIES_PLAN_GRAPH_VERSION,
  buildSeriesPlanGraph,
  isInterrupted,
  type PlanReviewRun,
  type SeriesPlan,
  type SeriesPlanApprovalRequest,
  type SeriesPlanGraphInput,
  type SeriesPlanPersistencePort,
  type SeriesPlanTaskName,
} from '../index.js';

function makeInput(overrides: Partial<SeriesPlanGraphInput> = {}): SeriesPlanGraphInput {
  return {
    seriesId: 'ser_1',
    channelId: 'ch_1',
    title: 'Hidden Balance Sheets',
    topic: 'How off-balance-sheet leases distort leverage ratios',
    episodeCount: 3,
    channelBrief: 'Channel: Anon Analyst (English). Plain-English breakdowns of public filings.',
    customFields: { target_audience: 'Retail investors' },
    planBrief: 'Plan an investigative finance series.',
    checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
    approver: 'owner',
    mode: 'initial',
    lockedEpisodes: [],
    maxRounds: 3,
    ...overrides,
  };
}

function makePersistenceMock() {
  const proposed: Array<{ seriesId: string; plan: SeriesPlan; reviewRun: PlanReviewRun }> = [];
  const materialized: Array<{
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }> = [];

  const port: SeriesPlanPersistencePort = {
    saveDraft: vi.fn(async () => {}),
    markProposed: vi.fn(async (input) => {
      proposed.push(input);
    }),
    approveAndMaterializeEpisodes: vi.fn(async (input) => {
      materialized.push(input);
    }),
  };

  return { port, proposed, materialized };
}

describe('series-plan LangGraph', () => {
  it('[REQ-series-005.S1] pauses at approval_gate for owner-approved channel and creates no episodes yet', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({ failRound1: false });

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
    });

    const result = await graph.invoke(makeInput({ approver: 'owner', episodeCount: 3 }), {
      configurable: { thread_id: `thread-${randomUUID()}` },
    });

    expect(isInterrupted(result)).toBe(true);
    const interrupts = result[INTERRUPT] as Array<{ value: SeriesPlanApprovalRequest }>;
    expect(interrupts).toHaveLength(1);
    expect(interrupts[0]?.value.graphVersion).toBe(SERIES_PLAN_GRAPH_VERSION);
    expect(persistence.proposed).toHaveLength(1);
    expect(persistence.proposed[0]?.plan.premise.length).toBeGreaterThan(0);
    expect(persistence.proposed[0]?.plan.promise.length).toBeGreaterThan(0);
    expect(persistence.proposed[0]?.plan.episodes).toHaveLength(3);
    expect(persistence.materialized).toHaveLength(0);
  });

  it('[REQ-series-005.S2] skips approval_gate and auto-materializes episodes for agent-approved channel', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({ failRound1: false });

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
    });

    const result = await graph.invoke(makeInput({ approver: 'agent', episodeCount: 3 }), {
      configurable: { thread_id: `thread-${randomUUID()}` },
    });

    expect(isInterrupted(result)).toBe(false);
    expect(result.outcome).toBe('approved');
    expect(persistence.materialized).toHaveLength(1);
    expect(persistence.materialized[0]?.plan.episodes.map((e) => e.order)).toEqual([1, 2, 3]);
  });

  it('[REQ-series-006.S1] runs draft -> measure -> review -> revise -> measure -> review loop and falls back to default checklist', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({ failRound1: true });
    const tasks: SeriesPlanTaskName[] = [];

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
      observer: {
        onTaskStart: ({ taskName }) => {
          tasks.push(taskName);
        },
      },
    });

    const result = await graph.invoke(
      makeInput({ approver: 'owner', episodeCount: 4, checklist: [] }),
      { configurable: { thread_id: `thread-${randomUUID()}` } },
    );

    expect(isInterrupted(result)).toBe(true);
    expect(tasks).toEqual([
      'series.plan.draft',
      'series.plan.measure',
      'series.plan.review',
      'series.plan.revise',
      'series.plan.measure',
      'series.plan.review',
    ]);
    expect(persistence.proposed).toHaveLength(1);
    const reviewRun = persistence.proposed[0]!.reviewRun;
    expect(reviewRun.passed).toBe(true);
    expect(reviewRun.rounds).toHaveLength(2);
    expect(reviewRun.rounds[0]?.allPassed).toBe(false);
    expect(reviewRun.rounds[1]?.allPassed).toBe(true);
    expect(reviewRun.rounds[1]?.checks).toHaveLength(SERIES_PLAN_DEFAULT_CHECKLIST.length);
  });

  it('[REQ-series-007.S1] stops unapproved after exhausting maxRounds without interrupting or materializing', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({ alwaysFailChecklist: true });

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
    });

    const result = await graph.invoke(makeInput({ approver: 'owner', maxRounds: 3 }), {
      configurable: { thread_id: `thread-${randomUUID()}` },
    });

    expect(isInterrupted(result)).toBe(false);
    expect(result.outcome).toBe('unapproved');
    expect(result.checklistPassed).toBe(false);
    expect(result.reviewRounds).toHaveLength(3);
    expect(persistence.proposed).toHaveLength(0);
    expect(persistence.materialized).toHaveLength(0);
  });

  it('[REQ-series-008.S2] resumes paused approval_gate with Command({ resume }) and materializes planned episodes', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({ failRound1: false });
    const threadId = `thread-${randomUUID()}`;

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
    });

    const paused = await graph.invoke(makeInput({ approver: 'owner', episodeCount: 4 }), {
      configurable: { thread_id: threadId },
    });
    expect(isInterrupted(paused)).toBe(true);

    const completed = await graph.invoke(
      new Command({ resume: { approved: true, note: 'Looks sharp' } }),
      { configurable: { thread_id: threadId } },
    );

    expect(isInterrupted(completed)).toBe(false);
    expect(completed.outcome).toBe('approved');
    expect(persistence.materialized).toHaveLength(1);
    expect(persistence.materialized[0]?.plan.episodes).toHaveLength(4);
  });

  it('[REQ-series-009.S1] passes ownerNotes, previousPlan, and lockedEpisodes during rework mode', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({ failRound1: false });
    const draftSpy = vi.spyOn(model, 'draftPlan');

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
    });

    await graph.invoke(
      makeInput({
        approver: 'agent',
        mode: 'rework',
        ownerNotes: 'Focus more on 2024 SEC filings',
        lockedEpisodes: [
          {
            id: 'ep_started',
            order: 1,
            title: 'Already Scripting',
            question: 'Q1?',
            status: 'scripting',
          },
        ],
      }),
      { configurable: { thread_id: `thread-${randomUUID()}` } },
    );

    expect(draftSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'rework',
        ownerNotes: 'Focus more on 2024 SEC filings',
        lockedEpisodes: [expect.objectContaining({ id: 'ep_started' })],
      }),
    );
    expect(persistence.materialized).toHaveLength(1);
  });

  it('[REQ-series-011.S1] retries from checkpoint after transient failure in series.plan.review without re-running series.plan.draft', async () => {
    const checkpointer = new MemorySaver();
    const persistence = makePersistenceMock();
    const model = new FakeSeriesPlannerModel({
      failRound1: false,
      failTaskOnce: 'series.plan.review',
      failErrorMessage: 'Model timeout',
    });
    const draftSpy = vi.spyOn(model, 'draftPlan');
    const threadId = `thread-${randomUUID()}`;

    const graph = buildSeriesPlanGraph(checkpointer, {
      modelPort: model,
      persistencePort: persistence.port,
    });

    await expect(
      graph.invoke(makeInput({ approver: 'owner' }), {
        configurable: { thread_id: threadId },
      }),
    ).rejects.toThrow('Model timeout');
    expect(draftSpy).toHaveBeenCalledTimes(1);

    // Retry from last checkpoint — must NOT re-run draftPlan
    const resumed = await graph.invoke(null, {
      configurable: { thread_id: threadId },
    });
    expect(isInterrupted(resumed)).toBe(true);
    expect(draftSpy).toHaveBeenCalledTimes(1);
    expect(persistence.proposed).toHaveLength(1);
  });

  it('[REQ-series-012.S1] survives rebuilding a fresh graph instance on the same checkpointer and resumes cleanly', async () => {
    const checkpointer = new MemorySaver();
    const persistence1 = makePersistenceMock();
    const threadId = `thread-${randomUUID()}`;

    const graph1 = buildSeriesPlanGraph(checkpointer, {
      modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
      persistencePort: persistence1.port,
    });
    const paused = await graph1.invoke(makeInput({ approver: 'owner', episodeCount: 3 }), {
      configurable: { thread_id: threadId },
    });
    expect(isInterrupted(paused)).toBe(true);

    // Simulate worker restart with a brand-new graph instance sharing the same checkpointer
    const persistence2 = makePersistenceMock();
    const graph2 = buildSeriesPlanGraph(checkpointer, {
      modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
      persistencePort: persistence2.port,
    });
    const completed = await graph2.invoke(
      new Command({ resume: { approved: true, note: 'Approved after restart' } }),
      { configurable: { thread_id: threadId } },
    );

    expect(isInterrupted(completed)).toBe(false);
    expect(completed.outcome).toBe('approved');
    expect(persistence2.materialized).toHaveLength(1);
    expect(persistence2.materialized[0]?.plan.episodes).toHaveLength(3);
  });
});
