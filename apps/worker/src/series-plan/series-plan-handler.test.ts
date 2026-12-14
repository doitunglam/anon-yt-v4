import {
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  type AgentEvent,
} from '@aio/agent-events';
import {
  FakeSeriesPlannerModel,
  MemorySaver,
  SERIES_PLAN_DEFAULT_CHECKLIST,
  type PlanReviewRun,
  type SeriesPlan,
} from '@aio/domain-agent';
import { describe, expect, it, vi } from 'vitest';
import {
  executeSeriesPlanJob,
  type EmitSeriesPlanEventInput,
  type SeriesPlanEventEmitter,
} from './series-plan-handler.js';
import type { SeriesPlanStorePort } from './series-plan-store.js';

function createWorkerHarness() {
  const emitted: EmitSeriesPlanEventInput[] = [];
  const proposed: Array<{ seriesId: string; plan: SeriesPlan; reviewRun: PlanReviewRun }> = [];
  const materialized: Array<{
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }> = [];
  const failures: Array<{
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
  }> = [];
  let seq = 1;

  const eventEmitter: SeriesPlanEventEmitter = {
    emit: vi.fn(async (event) => {
      emitted.push(event);
      return {
        ...event,
        seq: seq++,
        ts: '2026-11-29T00:00:00.000Z',
      } as AgentEvent;
    }),
    findLatestTraceId: vi.fn(async () => 'trace_1'),
  };

  const seriesStore: SeriesPlanStorePort = {
    saveDraft: vi.fn(async () => {}),
    markProposed: vi.fn(async (input) => {
      proposed.push(input);
    }),
    approveAndMaterializeEpisodes: vi.fn(async (input) => {
      materialized.push(input);
    }),
    markFailed: vi.fn(async (input) => {
      failures.push(input);
    }),
    clearFailure: vi.fn(async () => {}),
  };

  return { emitted, proposed, materialized, failures, eventEmitter, seriesStore };
}

describe('worker series-plan job execution', () => {
  it('[REQ-series-007.S1] persists failedTask=series.plan.review and emits failed event when checklist exhausts maxRounds', async () => {
    const h = createWorkerHarness();
    const checkpointer = new MemorySaver();

    await executeSeriesPlanJob(
      {
        kind: SERIES_PLAN_START_JOB,
        runId: 'run_unapproved',
        seriesId: 'ser_1',
        channelId: 'ch_1',
        title: 'Unapproved Series',
        topic: 'Topic',
        episodeCount: 3,
        channelBrief: 'Channel: Anon Analyst',
        customFields: {},
        planBrief: 'Plan brief',
        checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
        approver: 'owner',
        mode: 'initial',
        lockedEpisodes: [],
        maxRounds: 3,
        traceId: 'trace_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        seriesStore: h.seriesStore,
        modelPort: new FakeSeriesPlannerModel({ alwaysFailChecklist: true }),
        workerId: 'worker_1',
      },
    );

    expect(h.failures).toHaveLength(1);
    expect(h.failures[0]?.failedTask).toBe('series.plan.review');
    expect(h.failures[0]?.reviewRun?.passed).toBe(false);
    expect(h.emitted.some((e) => e.type === 'awaiting_approval')).toBe(false);
    expect(h.emitted).toContainEqual(
      expect.objectContaining({
        type: 'failed',
        failedTask: 'series.plan.review',
      }),
    );
    expect(h.materialized).toHaveLength(0);
  });

  it('[REQ-series-011.S1] records failedTask on transient node error and retries only from checkpoint on series-plan:retry', async () => {
    const h = createWorkerHarness();
    const checkpointer = new MemorySaver();
    const model = new FakeSeriesPlannerModel({
      failRound1: false,
      failTaskOnce: 'series.plan.review',
      failErrorMessage: 'Model timeout',
    });
    const draftSpy = vi.spyOn(model, 'draftPlan');

    await expect(
      executeSeriesPlanJob(
        {
          kind: SERIES_PLAN_START_JOB,
          runId: 'run_retry',
          seriesId: 'ser_1',
          channelId: 'ch_1',
          title: 'Retryable Series',
          topic: 'Topic',
          episodeCount: 3,
          channelBrief: 'Channel: Anon Analyst',
          customFields: {},
          planBrief: 'Plan brief',
          checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
          approver: 'owner',
          mode: 'initial',
          lockedEpisodes: [],
          maxRounds: 3,
          traceId: 'trace_1',
        },
        {
          checkpointer,
          eventEmitter: h.eventEmitter,
          seriesStore: h.seriesStore,
          modelPort: model,
          workerId: 'worker_1',
        },
      ),
    ).rejects.toThrow('Model timeout');

    expect(h.failures).toHaveLength(1);
    expect(h.failures[0]?.failedTask).toBe('series.plan.review');
    expect(h.emitted).toContainEqual(
      expect.objectContaining({
        type: 'failed',
        failedTask: 'series.plan.review',
      }),
    );
    expect(draftSpy).toHaveBeenCalledTimes(1);

    await executeSeriesPlanJob(
      {
        kind: SERIES_PLAN_RETRY_JOB,
        runId: 'run_retry',
        seriesId: 'ser_1',
        failedTask: 'series.plan.review',
        traceId: 'trace_1',
      },
      {
        checkpointer,
        eventEmitter: h.eventEmitter,
        seriesStore: h.seriesStore,
        modelPort: model,
        workerId: 'worker_1',
      },
    );

    expect(draftSpy).toHaveBeenCalledTimes(1);
    expect(h.proposed).toHaveLength(1);
    expect(h.emitted.some((e) => e.type === 'awaiting_approval')).toBe(true);
  });

  it('[REQ-series-012.S1] resumes paused series plan on a new worker handler instance via series-plan:resume', async () => {
    const h1 = createWorkerHarness();
    const sharedCheckpointer = new MemorySaver();

    await executeSeriesPlanJob(
      {
        kind: SERIES_PLAN_START_JOB,
        runId: 'run_restart',
        seriesId: 'ser_1',
        channelId: 'ch_1',
        title: 'Durable Series',
        topic: 'Topic',
        episodeCount: 3,
        channelBrief: 'Channel: Anon Analyst',
        customFields: {},
        planBrief: 'Plan brief',
        checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
        approver: 'owner',
        mode: 'initial',
        lockedEpisodes: [],
        maxRounds: 3,
        traceId: 'trace_1',
      },
      {
        checkpointer: sharedCheckpointer,
        eventEmitter: h1.eventEmitter,
        seriesStore: h1.seriesStore,
        modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
        workerId: 'worker_1',
      },
    );
    expect(h1.emitted.some((e) => e.type === 'awaiting_approval')).toBe(true);

    // Fresh worker harness simulating restart against the same checkpointer
    const h2 = createWorkerHarness();
    await executeSeriesPlanJob(
      {
        kind: SERIES_PLAN_RESUME_JOB,
        runId: 'run_restart',
        seriesId: 'ser_1',
        approved: true,
        note: 'Approved after restart',
        traceId: 'trace_1',
      },
      {
        checkpointer: sharedCheckpointer,
        eventEmitter: h2.eventEmitter,
        seriesStore: h2.seriesStore,
        modelPort: new FakeSeriesPlannerModel({ failRound1: false }),
        workerId: 'worker_2',
      },
    );

    expect(h2.materialized).toHaveLength(1);
    expect(h2.emitted.some((e) => e.type === 'resumed')).toBe(true);
    expect(h2.emitted.some((e) => e.type === 'completed')).toBe(true);
  });
});
