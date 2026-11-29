import type {
  AgentEvent,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import type { FieldLevel, FieldValuesMap } from '@aio/contract';
import { describe, expect, it, vi } from 'vitest';
import { ChannelNotFoundError, type Channel } from '../domain/channel.js';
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
import {
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
  type Episode,
  type Series,
  type SeriesActivityCounts,
} from '../domain/series.js';
import { ChannelsService } from './channels.service.js';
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
    delete: vi.fn(async (seriesId) => {
      const existing = seriesMap.get(seriesId);
      if (!existing) return false;
      seriesMap.delete(seriesId);
      const eps = episodesBySeries.get(seriesId) ?? [];
      episodesBySeries.delete(seriesId);
      fieldValues.delete(fvKey(existing.channelId, 'series', seriesId));
      for (const ep of eps) {
        fieldValues.delete(fvKey(existing.channelId, 'episode', ep.id));
      }
      return true;
    }),
    listEpisodes: vi.fn(async (seriesId) =>
      (episodesBySeries.get(seriesId) ?? [])
        .map((e) => structuredClone(e))
        .sort((a, b) => a.order - b.order),
    ),
    countPlannedEpisodesBySeriesIds: vi.fn(async (seriesIds) => {
      const counts = new Map<string, number>();
      for (const id of seriesIds) {
        const eps = episodesBySeries.get(id) ?? [];
        counts.set(id, eps.filter((e) => e.status === 'planned').length);
      }
      return counts;
    }),
    getChannelActivity: vi.fn(async (channelId): Promise<SeriesActivityCounts> => {
      const list = Array.from(seriesMap.values()).filter((s) => s.channelId === channelId);
      const draftingCount = list.filter((s) => s.planStatus === 'drafting').length;
      const waitingCount = list.filter((s) => s.planStatus === 'proposed').length;
      return {
        producing: draftingCount > 0,
        waitingCount,
        activeItemsCount: draftingCount + waitingCount,
      };
    }),
    listChannelActivities: vi.fn(async (channelIds) => {
      const result = new Map<string, SeriesActivityCounts>();
      for (const channelId of channelIds) {
        const list = Array.from(seriesMap.values()).filter((s) => s.channelId === channelId);
        const draftingCount = list.filter((s) => s.planStatus === 'drafting').length;
        const waitingCount = list.filter((s) => s.planStatus === 'proposed').length;
        result.set(channelId, {
          producing: draftingCount > 0,
          waitingCount,
          activeItemsCount: draftingCount + waitingCount,
        });
      }
      return result;
    }),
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

  const entityIdGenerator: EntityIdGenerator = {
    nextId: () => `id_${seqId++}`,
  };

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

  const seedFinanceChannel = (id = 'ch_1'): Channel => {
    const channel: Channel = {
      id,
      name: 'Anon Analyst',
      niche: 'finance',
      description: 'Plain-English breakdowns of public filings.',
      language: 'English',
      outputPlan: presetPlanForNiche('finance', () => `ot_${seqId++}`),
      fieldDefinitions: [],
      createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs),
    };
    channels.set(id, channel);
    return channel;
  };

  const seedCustomEmptyChannel = (id = 'ch_custom'): Channel => {
    const channel: Channel = {
      id,
      name: 'Empty Lab',
      niche: 'custom',
      description: '',
      language: 'English',
      outputPlan: presetPlanForNiche('custom', () => `ot_${seqId++}`),
      fieldDefinitions: [],
      createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs),
    };
    channels.set(id, channel);
    return channel;
  };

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

  const channelsService = new ChannelsService({
    channelRepository,
    seriesRepository,
    idGenerator: entityIdGenerator,
    clock,
  });

  return {
    seriesService,
    channelsService,
    channels,
    seriesMap,
    episodesBySeries,
    fieldValues,
    eventsByRun,
    startPayloads,
    resumePayloads,
    retryPayloads,
    publishedControls,
    eventBus,
    seedFinanceChannel,
    seedCustomEmptyChannel,
    fvKey,
  };
}

describe('SeriesService', () => {
  it('[REQ-series-001] creates, lists, updates, fetches, and deletes a series under an existing channel', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');

    const created = await h.seriesService.createSeries({
      channelId: 'ch_1',
      title: 'Hidden Balance Sheets',
      topic: 'How off-balance-sheet leases distort leverage ratios',
      episodeCount: 4,
    });

    expect(created.channelId).toBe('ch_1');
    expect(created.title).toBe('Hidden Balance Sheets');
    expect(created.episodeCount).toBe(4);
    expect(created.planStatus).toBe('none');
    expect(created.plan).toBeNull();
    expect(created.episodes).toEqual([]);

    const listed = await h.seriesService.listSeries({ channelId: 'ch_1' });
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(created.id);

    const updated = await h.seriesService.updateSeries({
      seriesId: created.id,
      title: 'Balance Sheet Traps',
      episodeCount: 6,
    });
    expect(updated.title).toBe('Balance Sheet Traps');
    expect(updated.episodeCount).toBe(6);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));

    // Seed planned episode + series custom field value to verify cascade on delete
    h.episodesBySeries.set(created.id, [
      {
        id: 'ep_1',
        seriesId: created.id,
        channelId: 'ch_1',
        order: 1,
        title: 'Ep 1',
        question: 'Q1?',
        pitch: 'P1',
        demand: '',
        surprise: '',
        cost: '',
        status: 'planned',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    h.fieldValues.set(h.fvKey('ch_1', 'series', created.id), { target_audience: 'Retail' });

    const del = await h.seriesService.deleteSeries({ seriesId: created.id });
    expect(del).toEqual({ ok: true });
    await expect(h.seriesService.getSeries({ seriesId: created.id })).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );
    expect(h.episodesBySeries.has(created.id)).toBe(false);
    expect(h.fieldValues.has(h.fvKey('ch_1', 'series', created.id))).toBe(false);
  });

  it('[REQ-series-001] throws ChannelNotFoundError when creating a series under a nonexistent channel', async () => {
    const h = createHarness();
    await expect(
      h.seriesService.createSeries({
        channelId: 'ch_missing',
        title: 'Orphan Series',
      }),
    ).rejects.toBeInstanceOf(ChannelNotFoundError);
  });

  it('[REQ-series-002] exposes active series-level custom fields on get and scopes givenTo fields + lean brief on startPlan', async () => {
    const h = createHarness();
    const channel = h.seedFinanceChannel('ch_1');
    const seriesPlanType = channel.outputPlan.types.find((t) => t.kind === 'series-plan')!;
    channel.fieldDefinitions = [
      {
        key: 'target_audience',
        label: 'Target Audience',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [seriesPlanType.id],
        removed: false,
      },
      {
        key: 'internal_memo',
        label: 'Internal Memo',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: false,
      },
      {
        key: 'old_note',
        label: 'Old Note',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [seriesPlanType.id],
        removed: true,
      },
    ];

    const created = await h.seriesService.createSeries({
      channelId: 'ch_1',
      title: 'SEC Deep Dives',
      topic: 'Annual 10-K red flags',
      episodeCount: 4,
    });
    h.fieldValues.set(h.fvKey('ch_1', 'series', created.id), {
      target_audience: 'Retail investors',
      internal_memo: 'Do not send to model',
    });

    const detail = await h.seriesService.getSeries({ seriesId: created.id });
    expect(detail.fieldDefinitions.map((d) => d.key)).toEqual([
      'target_audience',
      'internal_memo',
    ]);
    expect(detail.fieldValues).toEqual({
      target_audience: 'Retail investors',
      internal_memo: 'Do not send to model',
    });

    const started = await h.seriesService.startPlan({ seriesId: created.id });
    expect(started.runId).toBeTruthy();
    expect(started.series.planStatus).toBe('drafting');
    expect(h.startPayloads).toHaveLength(1);
    expect(h.startPayloads[0]?.channelBrief).toContain('Anon Analyst');
    expect(h.startPayloads[0]?.customFields).toEqual({
      target_audience: 'Retail investors',
    });
    expect(h.startPayloads[0]?.customFields).not.toHaveProperty('internal_memo');
  });

  it('[REQ-series-003] refuses startPlan when channel output plan is invalid or series is already drafting', async () => {
    const h = createHarness();
    h.seedCustomEmptyChannel('ch_custom');

    const customSeries = await h.seriesService.createSeries({
      channelId: 'ch_custom',
      title: 'Blocked Series',
    });

    await expect(
      h.seriesService.startPlan({ seriesId: customSeries.id }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SeriesPlanNotReadyError && err.message.includes('No outputs'),
    );
    expect(h.startPayloads).toHaveLength(0);

    h.seedFinanceChannel('ch_1');
    const draftingSeries = await h.seriesService.createSeries({
      channelId: 'ch_1',
      title: 'Already Drafting',
    });
    await h.seriesService.startPlan({ seriesId: draftingSeries.id });

    await expect(
      h.seriesService.startPlan({ seriesId: draftingSeries.id }),
    ).rejects.toBeInstanceOf(SeriesPlanConflictError);
    expect(h.startPayloads).toHaveLength(1);
  });

  it('[REQ-series-004] computes real ChannelActivitySummary on channels.get and channels.list from series statuses', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');

    const now = new Date();
    const mkSeries = (id: string, planStatus: Series['planStatus']): Series => ({
      id,
      channelId: 'ch_1',
      title: id,
      topic: '',
      episodeCount: 3,
      planStatus,
      plan: null,
      reviewRun: null,
      activeRunId: null,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });

    h.seriesMap.set('s1', mkSeries('s1', 'drafting'));
    h.seriesMap.set('s2', mkSeries('s2', 'proposed'));
    h.seriesMap.set('s3', mkSeries('s3', 'proposed'));
    h.seriesMap.set('s4', mkSeries('s4', 'approved'));

    const detail = await h.channelsService.getChannel({ channelId: 'ch_1' });
    expect(detail.activity).toEqual({
      producing: true,
      waitingCount: 2,
      activeItemsCount: 3,
    });

    const list = await h.channelsService.listChannels();
    expect(list[0]?.activity).toEqual({
      producing: true,
      waitingCount: 2,
      activeItemsCount: 3,
    });
  });

  it('[REQ-series-007] refuses approvePlan when plan is failed or checklist did not pass', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seriesMap.set('ser_failed', {
      id: 'ser_failed',
      channelId: 'ch_1',
      title: 'Failed Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 1,
            allPassed: false,
            checks: [{ criterion: 'C1', passed: false, note: 'Not specific' }],
          },
        ],
      },
      activeRunId: 'run_failed',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      h.seriesService.approvePlan({ seriesId: 'ser_failed' }),
    ).rejects.toBeInstanceOf(SeriesPlanConflictError);
    expect(h.resumePayloads).toHaveLength(0);
  });

  it('[REQ-series-008] enqueues series-plan:resume when approving a proposed plan with passed checklist', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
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

    const res = await h.seriesService.approvePlan({
      seriesId: 'ser_proposed',
      note: 'Looks sharp',
    });
    expect(res).toEqual({ ok: true, runId: 'run_42' });
    expect(h.resumePayloads).toHaveLength(1);
    expect(h.resumePayloads[0]).toMatchObject({
      runId: 'run_42',
      seriesId: 'ser_proposed',
      approved: true,
      note: 'Looks sharp',
    });
  });

  it('[REQ-series-009] enqueues rework job with owner notes, previousPlan, and locked non-planned episodes', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seriesMap.set('ser_rework', {
      id: 'ser_rework',
      channelId: 'ch_1',
      title: 'Rework Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'approved',
      plan: {
        premise: 'Old premise',
        promise: 'Old promise',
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
      reviewRun: { passed: true, rounds: [] },
      activeRunId: 'run_old',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });
    h.episodesBySeries.set('ser_rework', [
      {
        id: 'ep_started',
        seriesId: 'ser_rework',
        channelId: 'ch_1',
        order: 1,
        title: 'Already Scripting',
        question: 'Q1?',
        pitch: 'P1',
        demand: '',
        surprise: '',
        cost: '',
        status: 'scripting',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ep_planned',
        seriesId: 'ser_rework',
        channelId: 'ch_1',
        order: 2,
        title: 'Still Planned',
        question: 'Q2?',
        pitch: 'P2',
        demand: '',
        surprise: '',
        cost: '',
        status: 'planned',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const res = await h.seriesService.reworkPlan({
      seriesId: 'ser_rework',
      notes: 'Focus more on 2024 SEC filings',
    });

    expect(res.series.planStatus).toBe('drafting');
    expect(h.startPayloads).toHaveLength(1);
    expect(h.startPayloads[0]).toMatchObject({
      seriesId: 'ser_rework',
      mode: 'rework',
      ownerNotes: 'Focus more on 2024 SEC filings',
    });
    expect(h.startPayloads[0]?.previousPlan?.premise).toBe('Old premise');
    expect(h.startPayloads[0]?.lockedEpisodes).toEqual([
      expect.objectContaining({ id: 'ep_started', status: 'scripting' }),
    ]);
  });

  it('[REQ-series-010] replays missed planEvents after afterSeq and streams live events without duplicates', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seriesMap.set('ser_stream', {
      id: 'ser_stream',
      channelId: 'ch_1',
      title: 'Streaming Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'drafting',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_stream',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });
    h.eventsByRun.set('run_stream', [
      {
        type: 'queued',
        runId: 'run_stream',
        seq: 1,
        traceId: 't1',
        ts: now.toISOString(),
      },
      {
        type: 'step',
        runId: 'run_stream',
        seq: 2,
        traceId: 't1',
        ts: now.toISOString(),
        node: 'series.plan.draft',
      },
      {
        type: 'step',
        runId: 'run_stream',
        seq: 3,
        traceId: 't1',
        ts: now.toISOString(),
        node: 'series.plan.measure',
      },
    ]);

    const received: AgentEvent[] = [];
    const iter = h.seriesService.streamPlanEvents({ seriesId: 'ser_stream', afterSeq: 2 });

    const first = await iter.next();
    expect(first.done).toBe(false);
    received.push(first.value as AgentEvent);

    const nextPromise = iter.next();
    await h.eventBus.publishEvent({
      type: 'awaiting_approval',
      runId: 'run_stream',
      seq: 4,
      traceId: 't1',
      ts: now.toISOString(),
      prompt: 'Approve series plan',
    });
    const second = await nextPromise;
    expect(second.done).toBe(false);
    received.push(second.value as AgentEvent);

    expect(received.map((e) => e.seq)).toEqual([3, 4]);
    await iter.return();
  });

  it('[REQ-series-011] enqueues series-plan:retry for exact failedTask and rejects retry when not failed', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seriesMap.set('ser_fail', {
      id: 'ser_fail',
      channelId: 'ch_1',
      title: 'Failed Task Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_fail',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
      createdAt: now,
      updatedAt: now,
    });

    const retry = await h.seriesService.retryPlanTask({ seriesId: 'ser_fail' });
    expect(retry).toEqual({
      runId: 'run_fail',
      failedTask: 'series.plan.review',
    });
    expect(h.retryPayloads).toHaveLength(1);
    expect(h.retryPayloads[0]).toMatchObject({
      runId: 'run_fail',
      seriesId: 'ser_fail',
      failedTask: 'series.plan.review',
    });

    h.seriesMap.set('ser_ok', {
      id: 'ser_ok',
      channelId: 'ch_1',
      title: 'Proposed Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'proposed',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_ok',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });
    await expect(
      h.seriesService.retryPlanTask({ seriesId: 'ser_ok' }),
    ).rejects.toBeInstanceOf(SeriesPlanConflictError);
  });
});
