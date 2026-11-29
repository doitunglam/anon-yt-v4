import type {
  AgentEvent,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import type { FieldLevel, FieldValuesMap } from '@aio/contract';
import { describe, expect, it, vi } from 'vitest';
import type { Channel } from '../domain/channel.js';
import type {
  ChannelRepository,
  Clock,
  EntityIdGenerator,
  EventBus,
  IdGenerator,
  RunRepository,
  SeriesJobQueue,
  SeriesRepository,
} from '../domain/ports.js';
import { presetPlanForNiche } from '../domain/presets.js';
import type { Run } from '../domain/run.js';
import { SeriesPlanConflictError, type Episode, type Series } from '../domain/series.js';
import { SeriesService } from './series.service.js';

function createHarness() {
  const channels = new Map<string, Channel>();
  const seriesMap = new Map<string, Series>();
  const episodesBySeries = new Map<string, Episode[]>();
  const fieldValues = new Map<string, FieldValuesMap>();
  const runs = new Map<string, Run>();
  const eventsByRun = new Map<string, AgentEvent[]>();
  const subscribers = new Map<string, Set<(event: AgentEvent) => void>>();

  const startPayloads: Array<Omit<SeriesPlanStartJobData, 'kind'>> = [];
  const resumePayloads: Array<Omit<SeriesPlanResumeJobData, 'kind'>> = [];
  const retryPayloads: Array<Omit<SeriesPlanRetryJobData, 'kind'>> = [];
  const publishedControls: RunControlMessage[] = [];

  let nowMs = Date.parse('2026-11-29T00:00:00.000Z');
  let seqId = 1;
  let runSeq = 1;

  const fvKey = (channelId: string, level: FieldLevel, entityId: string) =>
    `${channelId}:${level}:${entityId}`;

  const channelRepository: ChannelRepository = {
    create: vi.fn(async (channel) => {
      channels.set(channel.id, structuredClone(channel));
    }),
    findById: vi.fn(async (channelId) => {
      const ch = channels.get(channelId);
      return ch ? structuredClone(ch) : null;
    }),
    listAll: vi.fn(async () => Array.from(channels.values()).map((c) => structuredClone(c))),
    update: vi.fn(async (patch) => {
      const ch = channels.get(patch.id);
      if (!ch) return;
      channels.set(patch.id, { ...ch, ...structuredClone(patch) });
    }),
    updateOutputPlan: vi.fn(async () => {
      throw new Error('not used by the series tests');
    }),
    setStepReview: vi.fn(async () => {
      throw new Error('not used by the series tests');
    }),
    updateFieldDefinitions: vi.fn(async () => {
      throw new Error('not used by the series tests');
    }),
    delete: vi.fn(async (channelId) => channels.delete(channelId)),
    getFieldValues: vi.fn(async (channelId, level, entityId) => ({
      ...(fieldValues.get(fvKey(channelId, level, entityId)) ?? {}),
    })),
    setFieldValues: vi.fn(async (channelId, level, entityId, patch) => {
      const key = fvKey(channelId, level, entityId);
      const stored: FieldValuesMap = { ...(fieldValues.get(key) ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete stored[k];
        else stored[k] = structuredClone(v) as string | string[];
      }
      fieldValues.set(key, stored);
      return { ...stored };
    }),
  };

  const seriesRepository: SeriesRepository = {
    create: vi.fn(async (series) => {
      seriesMap.set(series.id, structuredClone(series));
    }),
    findById: vi.fn(async (seriesId) => {
      const s = seriesMap.get(seriesId);
      return s ? structuredClone(s) : null;
    }),
    listByChannel: vi.fn(async (channelId) =>
      Array.from(seriesMap.values())
        .filter((s) => s.channelId === channelId)
        .map((s) => structuredClone(s)),
    ),
    update: vi.fn(async (series) => {
      seriesMap.set(series.id, structuredClone(series));
    }),
    delete: vi.fn(async (seriesId) => seriesMap.delete(seriesId)),
    listEpisodes: vi.fn(async (seriesId) =>
      (episodesBySeries.get(seriesId) ?? []).map((e) => structuredClone(e)),
    ),
    countPlannedEpisodesBySeriesIds: vi.fn(async () => new Map<string, number>()),
    getChannelActivity: vi.fn(async () => ({
      producing: false,
      waitingCount: 0,
      activeItemsCount: 0,
    })),
    listChannelActivities: vi.fn(async () => new Map()),
  };

  const runRepository: RunRepository = {
    createRunWithEvent: vi.fn(async (run, initialEvent) => {
      runs.set(run.id, run);
      eventsByRun.set(run.id, [initialEvent]);
    }),
    findById: vi.fn(async (runId) => runs.get(runId) ?? null),
    listAll: vi.fn(async () => Array.from(runs.values())),
    listEventsAfter: vi.fn(async (runId, afterSeq) => {
      const list = eventsByRun.get(runId) ?? [];
      return afterSeq === undefined ? list : list.filter((ev) => ev.seq > afterSeq);
    }),
    checkHealth: vi.fn(async () => true),
  };

  const seriesJobQueue: SeriesJobQueue = {
    enqueueSeriesPlanStart: vi.fn(async (payload) => {
      startPayloads.push(payload);
    }),
    enqueueSeriesPlanResume: vi.fn(async (payload) => {
      resumePayloads.push(payload);
    }),
    enqueueSeriesPlanRetry: vi.fn(async (payload) => {
      retryPayloads.push(payload);
    }),
  };

  const eventBus: EventBus = {
    publishEvent: vi.fn(async (event) => {
      const list = eventsByRun.get(event.runId) ?? [];
      list.push(event);
      eventsByRun.set(event.runId, list);
      for (const listener of subscribers.get(event.runId) ?? []) {
        listener(event);
      }
    }),
    publishControl: vi.fn(async (msg) => {
      publishedControls.push(msg);
    }),
    subscribeRunEvents: vi.fn(async (runId, onEvent) => {
      let set = subscribers.get(runId);
      if (!set) {
        set = new Set();
        subscribers.set(runId, set);
      }
      set.add(onEvent);
      return async () => {
        set.delete(onEvent);
      };
    }),
  };

  const entityIdGenerator: EntityIdGenerator = { nextId: () => `id_${seqId++}` };
  const idGenerator: IdGenerator = {
    nextRunId: () => `run_${runSeq++}`,
    nextTraceId: () => `trace_${runSeq}`,
  };
  const clock: Clock = {
    now: () => {
      nowMs += 1000;
      return new Date(nowMs);
    },
  };

  const channel: Channel = {
    id: 'ch_1',
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
    language: 'English',
    outputPlan: presetPlanForNiche('finance', () => `ot_${seqId++}`),
    fieldDefinitions: [],
    createdAt: new Date(nowMs),
    updatedAt: new Date(nowMs),
  };
  channels.set(channel.id, channel);

  const seriesService = new SeriesService({
    seriesRepository,
    channelRepository,
    runRepository,
    seriesJobQueue,
    eventBus,
    entityIdGenerator,
    idGenerator,
    clock,
  });

  return {
    seriesService,
    seriesMap,
    runs,
    eventsByRun,
    resumePayloads,
    retryPayloads,
    publishedControls,
    eventBus,
  };
}

describe('SeriesService fix1 regressions (B1, B2, N1, N5)', () => {
  it('B1: approvePlan moves series to drafting and rejects a duplicate approve so only one resume is enqueued', async () => {
    const h = createHarness();
    const now = new Date();
    h.seriesMap.set('ser_proposed', {
      id: 'ser_proposed',
      channelId: 'ch_1',
      title: 'Proposed Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'proposed',
      plan: {
        premise: 'Premise',
        promise: 'Promise',
        episodes: [
          {
            order: 1,
            title: 'Ep 1',
            question: 'Q1?',
            pitch: 'P1',
            demand: 'D',
            surprise: 'S',
            cost: 'C',
          },
        ],
      },
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: true,
            checks: [{ criterion: 'C1', passed: true, note: 'OK' }],
          },
        ],
      },
      activeRunId: 'run_42',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });

    const first = await h.seriesService.approvePlan({ seriesId: 'ser_proposed' });
    expect(first).toEqual({ ok: true, runId: 'run_42' });
    expect(h.seriesMap.get('ser_proposed')?.planStatus).toBe('drafting');
    expect(h.resumePayloads).toHaveLength(1);

    await expect(h.seriesService.approvePlan({ seriesId: 'ser_proposed' })).rejects.toBeInstanceOf(
      SeriesPlanConflictError,
    );
    expect(h.resumePayloads).toHaveLength(1);
  });

  it('B2: streamPlanEvents after retryPlanTask does not close on the old failed event and streams new retry events', async () => {
    const h = createHarness();
    const now = new Date();
    h.seriesMap.set('ser_retry', {
      id: 'ser_retry',
      channelId: 'ch_1',
      title: 'Retry Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_retry',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
      createdAt: now,
      updatedAt: now,
    });
    h.runs.set('run_retry', {
      id: 'run_retry',
      status: 'failed',
      prompt: 'series-plan:ser_retry',
      createdAt: now,
      updatedAt: now,
    });
    h.eventsByRun.set('run_retry', [
      { type: 'queued', runId: 'run_retry', seq: 1, traceId: 't1', ts: now.toISOString() },
      {
        type: 'step',
        runId: 'run_retry',
        seq: 2,
        traceId: 't1',
        ts: now.toISOString(),
        node: 'series.plan.draft',
      },
      {
        type: 'failed',
        runId: 'run_retry',
        seq: 3,
        traceId: 't1',
        ts: now.toISOString(),
        error: 'Model timeout',
        failedTask: 'series.plan.review',
      },
    ]);

    await h.seriesService.retryPlanTask({ seriesId: 'ser_retry' });
    expect(h.seriesMap.get('ser_retry')?.planStatus).toBe('drafting');

    // Open SSE without afterSeq while runs.status is still 'failed' (before worker picks up retry)
    const iter = h.seriesService.streamPlanEvents({ seriesId: 'ser_retry' });
    const seqs: number[] = [];

    for (let i = 0; i < 3; i += 1) {
      const next = await iter.next();
      expect(next.done).toBe(false);
      seqs.push((next.value as AgentEvent).seq);
    }

    // Stream must still be open for live retry events (seq 4, 5, 6)
    const nextLive = iter.next();
    await h.eventBus.publishEvent({
      type: 'running',
      runId: 'run_retry',
      seq: 4,
      traceId: 't1',
      ts: now.toISOString(),
      workerId: 'worker_1',
    });
    const ev4 = await nextLive;
    expect(ev4.done).toBe(false);
    seqs.push((ev4.value as AgentEvent).seq);

    const nextStep = iter.next();
    await h.eventBus.publishEvent({
      type: 'step',
      runId: 'run_retry',
      seq: 5,
      traceId: 't1',
      ts: now.toISOString(),
      node: 'series.plan.review',
    });
    const ev5 = await nextStep;
    expect(ev5.done).toBe(false);
    seqs.push((ev5.value as AgentEvent).seq);

    const nextApproval = iter.next();
    await h.eventBus.publishEvent({
      type: 'awaiting_approval',
      runId: 'run_retry',
      seq: 6,
      traceId: 't1',
      ts: now.toISOString(),
      prompt: 'Approve series plan',
    });
    const ev6 = await nextApproval;
    expect(ev6.done).toBe(false);
    seqs.push((ev6.value as AgentEvent).seq);

    expect(seqs).toEqual([1, 2, 3, 4, 5, 6]);
    await iter.return();
  });

  it('N1: retryPlanTask rejects checklist-exhausted failures so owner must rework instead', async () => {
    const h = createHarness();
    const now = new Date();
    h.seriesMap.set('ser_exhausted', {
      id: 'ser_exhausted',
      channelId: 'ch_1',
      title: 'Exhausted Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 3,
            allPassed: false,
            checks: [{ criterion: 'C1', passed: false, note: 'Still failing' }],
          },
        ],
      },
      activeRunId: 'run_exhausted',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      h.seriesService.retryPlanTask({ seriesId: 'ser_exhausted' }),
    ).rejects.toBeInstanceOf(SeriesPlanConflictError);
    expect(h.retryPayloads).toHaveLength(0);
  });

  it('N5: deleteSeries publishes cancel control message when series has an active run', async () => {
    const h = createHarness();
    const now = new Date();
    h.seriesMap.set('ser_active', {
      id: 'ser_active',
      channelId: 'ch_1',
      title: 'Active Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'drafting',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_active',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });

    const res = await h.seriesService.deleteSeries({ seriesId: 'ser_active' });
    expect(res).toEqual({ ok: true });
    expect(h.publishedControls).toContainEqual({
      action: 'cancel',
      runId: 'run_active',
      reason: 'Series deleted',
    });
  });

  it('R1: rework resets stale reviewRun and allows retryPlanTask after a task failure in run 2', async () => {
    const h = createHarness();
    const now = new Date();
    h.seriesMap.set('ser_r1', {
      id: 'ser_r1',
      channelId: 'ch_1',
      title: 'Exhausted Then Reworked',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 3,
            allPassed: false,
            checks: [{ criterion: 'C1', passed: false, note: 'Still failing' }],
          },
        ],
      },
      activeRunId: 'run_1_exhausted',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
      createdAt: now,
      updatedAt: now,
    });

    // Run 1 exhausted -> Retry refused
    await expect(h.seriesService.retryPlanTask({ seriesId: 'ser_r1' })).rejects.toBeInstanceOf(
      SeriesPlanConflictError,
    );

    // Owner clicks Rework -> starts Run 2 and clears stale reviewRun
    const reworked = await h.seriesService.reworkPlan({
      seriesId: 'ser_r1',
      notes: 'Focus on primary 10-K filings',
    });
    expect(reworked.series.planStatus).toBe('drafting');
    expect(reworked.series.reviewRun).toBeNull();
    expect(h.seriesMap.get('ser_r1')?.reviewRun).toBeNull();

    // Run 2 fails on a transient task error in series.plan.draft
    const run2Series = h.seriesMap.get('ser_r1')!;
    h.seriesMap.set('ser_r1', {
      ...run2Series,
      planStatus: 'failed',
      failedTask: 'series.plan.draft',
      failedError: 'Model timeout',
    });

    // Retry MUST be allowed for Run 2's task failure
    const retry = await h.seriesService.retryPlanTask({ seriesId: 'ser_r1' });
    expect(retry).toEqual({
      runId: reworked.runId,
      failedTask: 'series.plan.draft',
    });
    expect(h.retryPayloads).toHaveLength(1);
    expect(h.retryPayloads[0]).toMatchObject({
      runId: reworked.runId,
      seriesId: 'ser_r1',
      failedTask: 'series.plan.draft',
    });
  });
});
