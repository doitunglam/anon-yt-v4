import type {
  AgentEvent,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import type { FieldLevel, FieldValuesMap, SeriesPlan } from '@aio/contract';
import { vi } from 'vitest';
import { ChannelsService } from '../application/channels.service.js';
import { SeriesService } from '../application/series.service.js';
import type { Channel } from '../domain/channel.js';
import { validateOutputPlan } from '../domain/output-kinds.js';
import { DEFAULT_PRODUCTION_SETTINGS } from '../domain/production-settings.js';
import { buildStartInput } from '../domain/series-start-input.js';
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
import { isTerminalStatus, type Run } from '../domain/run.js';
import {
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
  type Episode,
  type Series,
  type SeriesActivityCounts,
} from '../domain/series.js';

/*
 * In-memory double of the series repository port (design.md → Repository port, REQ-series-019).
 *
 * It implements the port's write methods with the same semantics as DrizzleSeriesRepository:
 * every write is one atomic step that decides from the stored ("locked") row, never from a copy
 * the caller read earlier; runs and their events live in the same store, so cancelling a
 * superseded run is part of the same step. There is no whole-row `update(series)` (N1).
 *
 * The port types are declared here until ports.ts declares them; SeriesService receives the
 * double through `as unknown as SeriesRepository`, so a service that still calls a method the
 * port no longer has fails loudly instead of running a different path.
 */

export interface SeriesMetadataPatch {
  title?: string;
  topic?: string;
  episodeCount?: number;
}

export interface PlanRunIntent {
  mode: 'initial' | 'rework';
  runId: string;
  traceId: string;
  ownerNotes?: string;
}

export interface PlanRunStarted {
  series: Series;
  channel: Channel;
  previousPlan: SeriesPlan | null;
  lockedEpisodes: Episode[];
  queuedEvent: AgentEvent;
  cancelledEvent: AgentEvent | null;
}

export interface ApproveResult {
  series: Series;
  runId: string;
  threadId: string;
}

export interface RetryStarted {
  series: Series;
  failedTask: string;
  threadId: string;
  queuedEvent: AgentEvent;
}

export interface SeriesRepositoryPort {
  create(series: Series): Promise<void>;
  findById(seriesId: string): Promise<Series | null>;
  listByChannel(channelId: string): Promise<Series[]>;
  listEpisodes(seriesId: string): Promise<Episode[]>;
  countPlannedEpisodesBySeriesIds(seriesIds: string[]): Promise<Map<string, number>>;
  getChannelActivity(channelId: string): Promise<SeriesActivityCounts>;
  listChannelActivities(channelIds: string[]): Promise<Map<string, SeriesActivityCounts>>;
  updateMetadata(seriesId: string, patch: SeriesMetadataPatch, now: Date): Promise<Series>;
  beginPlanRun(seriesId: string, intent: PlanRunIntent, now: Date): Promise<PlanRunStarted>;
  approve(seriesId: string, now: Date): Promise<ApproveResult>;
  beginRetry(
    seriesId: string,
    intent: { runId: string; traceId: string },
    now: Date,
  ): Promise<RetryStarted>;
  failQueuedRun(
    seriesId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<AgentEvent | null>;
  revertApprove(seriesId: string, runId: string, now: Date): Promise<void>;
  delete(seriesId: string, now: Date): Promise<{ cancelledEvent: AgentEvent | null }>;
}

/** The series row as stored: the domain Series plus its plan thread. */
export type StoredSeries = Series & { planThreadId?: string | null };

/** design.md → Definitions → Checklist-exhausted failure (never reads failedError text). */
export function isChecklistExhausted(s: Series): boolean {
  return (
    s.planStatus === 'failed' &&
    s.failedTask === 'series.plan.review' &&
    s.reviewRun !== null &&
    s.reviewRun.passed === false
  );
}

const RUN_STATUS_FOR_PLAN: Record<Series['planStatus'], Run['status']> = {
  none: 'cancelled',
  drafting: 'running',
  proposed: 'awaiting_approval',
  approved: 'completed',
  failed: 'failed',
};

export function createSeriesHarness() {
  const channels = new Map<string, Channel>();
  const seriesMap = new Map<string, StoredSeries>();
  const episodesBySeries = new Map<string, Episode[]>();
  const fieldValues = new Map<string, FieldValuesMap>();
  const runs = new Map<string, Run>();
  const eventsByRun = new Map<string, AgentEvent[]>();
  const subscribers = new Map<string, Set<(event: AgentEvent) => void>>();

  const startPayloads: Array<Omit<SeriesPlanStartJobData, 'kind'>> = [];
  const resumePayloads: Array<Omit<SeriesPlanResumeJobData, 'kind'>> = [];
  const retryPayloads: Array<Omit<SeriesPlanRetryJobData, 'kind'>> = [];
  const publishedControls: RunControlMessage[] = [];
  const publishedEvents: AgentEvent[] = [];
  const queue = { failWith: null as string | null };

  let nowMs = Date.parse('2026-11-29T00:00:00.000Z');
  let seqId = 1;
  let runSeq = 1;

  const fvKey = (channelId: string, level: FieldLevel, entityId: string) =>
    `${channelId}:${level}:${entityId}`;

  const clone = <T>(v: T): T => structuredClone(v);

  const lastEvent = (runId: string) => {
    const list = eventsByRun.get(runId) ?? [];
    return list[list.length - 1];
  };

  /** Appends to a run that is not terminal (REQ-series-016 M2); returns null when it is. */
  const append = (
    runId: string,
    partial: Omit<AgentEvent, 'seq' | 'runId' | 'traceId' | 'ts'> & { traceId?: string },
    now: Date,
  ): AgentEvent | null => {
    const run = runs.get(runId);
    if (!run || isTerminalStatus(run.status)) return null;
    const list = eventsByRun.get(runId) ?? [];
    const event = {
      ...partial,
      runId,
      seq: (list[list.length - 1]?.seq ?? 0) + 1,
      traceId: partial.traceId ?? list[list.length - 1]?.traceId ?? 'trace',
      ts: now.toISOString(),
    } as AgentEvent;
    list.push(event);
    eventsByRun.set(runId, list);
    const type = event.type;
    run.status =
      type === 'completed' || type === 'failed' || type === 'cancelled'
        ? type
        : type === 'awaiting_approval'
          ? 'awaiting_approval'
          : type === 'queued'
            ? 'queued'
            : 'running';
    run.updatedAt = now;
    return clone(event);
  };

  const cancelActive = (s: StoredSeries, reason: string, now: Date): AgentEvent | null => {
    if (!s.activeRunId) return null;
    return append(s.activeRunId, { type: 'cancelled', reason } as never, now);
  };

  const insertRun = (
    runId: string,
    traceId: string,
    seriesId: string,
    now: Date,
    payload: Record<string, unknown> = {},
  ) => {
    const run: Run = {
      id: runId,
      status: 'queued',
      prompt: `series-plan:${seriesId}`,
      createdAt: now,
      updatedAt: now,
    };
    runs.set(runId, run);
    const queuedEvent: AgentEvent = {
      type: 'queued',
      runId,
      seq: 1,
      traceId,
      ts: now.toISOString(),
      ...payload,
    };
    eventsByRun.set(runId, [queuedEvent]);
    return clone(queuedEvent);
  };

  const locked = (seriesId: string): StoredSeries => {
    const s = seriesMap.get(seriesId);
    if (!s) throw new SeriesNotFoundError(seriesId);
    return s;
  };

  const activityOf = (channelId: string): SeriesActivityCounts => {
    const list = Array.from(seriesMap.values()).filter((s) => s.channelId === channelId);
    const drafting = list.filter((s) => s.planStatus === 'drafting').length;
    const waiting = list.filter((s) => s.planStatus === 'proposed').length;
    return { producing: drafting > 0, waitingCount: waiting, activeItemsCount: drafting + waiting };
  };

  const repository: SeriesRepositoryPort = {
    async create(series) {
      seriesMap.set(series.id, { ...clone(series), planThreadId: null });
    },
    async findById(seriesId) {
      const s = seriesMap.get(seriesId);
      if (!s) return null;
      const { planThreadId: _thread, ...rest } = clone(s);
      return rest;
    },
    async listByChannel(channelId) {
      return Array.from(seriesMap.values())
        .filter((s) => s.channelId === channelId)
        .map((s) => {
          const { planThreadId: _thread, ...rest } = clone(s);
          return rest;
        });
    },
    async listEpisodes(seriesId) {
      // Same semantics as DrizzleSeriesRepository.listEpisodes (REQ-video-002 M2): every episode
      // carries its rank among this store's `waiting` episodes (the double's store is the whole
      // database), so a series card and episodes.get never disagree.
      const waiting = [...episodesBySeries.values()]
        .flat()
        .filter((episode) => episode.status === 'waiting')
        .sort((a, b) => {
          const ta = a.requestedAt?.getTime() ?? 0;
          const tb = b.requestedAt?.getTime() ?? 0;
          return ta !== tb ? ta - tb : a.id.localeCompare(b.id);
        });
      return (episodesBySeries.get(seriesId) ?? [])
        .map((episode) => {
          const index = waiting.findIndex((entry) => entry.id === episode.id);
          return {
            ...clone(episode),
            requestedAt: episode.requestedAt ?? null,
            linePosition: index === -1 ? null : index + 1,
          };
        })
        .sort((a, b) => a.order - b.order);
    },
    async countPlannedEpisodesBySeriesIds(seriesIds) {
      const counts = new Map<string, number>();
      for (const id of seriesIds) {
        counts.set(
          id,
          (episodesBySeries.get(id) ?? []).filter((e) => e.status === 'planned').length,
        );
      }
      return counts;
    },
    async getChannelActivity(channelId) {
      return activityOf(channelId);
    },
    async listChannelActivities(channelIds) {
      return new Map(channelIds.map((id) => [id, activityOf(id)]));
    },
    async updateMetadata(seriesId, patch, now) {
      const s = locked(seriesId);
      if (patch.title !== undefined) s.title = patch.title;
      if (patch.topic !== undefined) s.topic = patch.topic;
      if (patch.episodeCount !== undefined) s.episodeCount = patch.episodeCount;
      s.updatedAt = new Date(now);
      const { planThreadId: _thread, ...rest } = clone(s);
      return rest;
    },
    async beginPlanRun(seriesId, intent, now) {
      const s = locked(seriesId);
      const channel = channels.get(s.channelId);
      if (!channel) throw new SeriesNotFoundError(seriesId);
      if (intent.mode === 'initial') {
        if (s.planStatus === 'drafting') {
          throw new SeriesPlanConflictError('Series plan is already drafting');
        }
        if (s.planStatus === 'proposed' || s.planStatus === 'approved') {
          throw new SeriesPlanConflictError('Series already has a plan; use Rework Plan');
        }
      } else if (s.planStatus === 'none') {
        throw new SeriesPlanConflictError('Generate a plan first');
      }
      const validation = validateOutputPlan(channel.outputPlan, channel.fieldDefinitions);
      if (!validation.valid) {
        throw new SeriesPlanNotReadyError(validation.refusal ?? 'Channel output plan is not ready');
      }
      const seriesPlanType = channel.outputPlan.types.find((t) => t.kind === 'series-plan');
      if (!seriesPlanType) {
        throw new SeriesPlanNotReadyError('No Series plan');
      }

      const previousPlan = clone(s.plan);
      const lockedEpisodes = (episodesBySeries.get(seriesId) ?? [])
        .filter((e) => e.status !== 'planned')
        .map(clone);
      const cancelledEvent = cancelActive(s, 'Rework requested by owner', now);

      // Build the start input inside the transaction (REQ-series-011 M5, REQ-series-019 M3).
      // Use the shared domain function to ensure both backends construct the start input identically.
      const seriesFieldValues = fieldValues.get(fvKey(channel.id, 'series', seriesId)) ?? {};
      const channelFieldValues = fieldValues.get(fvKey(channel.id, 'channel', channel.id)) ?? {};

      const lockedEpisodesForInput = lockedEpisodes.map((ep) => ({
        id: ep.id,
        order: ep.order,
        title: ep.title,
        question: ep.question,
        status: ep.status,
      }));

      const startInput = buildStartInput({
        maxRounds: DEFAULT_PRODUCTION_SETTINGS.seriesPlanReviewRounds,
        seriesId,
        channelId: channel.id,
        series: {
          title: s.title,
          topic: s.topic,
          episodeCount: s.episodeCount,
          plan: s.plan,
        },
        channel: {
          id: channel.id,
          name: channel.name,
          niche: channel.niche,
          language: channel.language,
          description: channel.description,
          outputPlan: channel.outputPlan,
          fieldDefinitions: channel.fieldDefinitions,
        },
        seriesFieldValues,
        channelFieldValues,
        lockedEpisodes: lockedEpisodesForInput,
        mode: intent.mode,
        ownerNotes: intent.ownerNotes,
      });

      // Store the start input in the queued event payload (REQ-series-011 M5, REQ-series-019 M3).
      const queuedEvent = insertRun(intent.runId, intent.traceId, seriesId, now, {
        startInput,
      });
      s.planStatus = 'drafting';
      s.activeRunId = intent.runId;
      s.planThreadId = intent.runId;
      s.reviewRun = null;
      s.failedTask = null;
      s.failedError = null;
      s.updatedAt = new Date(now);
      const { planThreadId: _thread, ...series } = clone(s);
      return {
        series,
        channel: clone(channel),
        previousPlan,
        lockedEpisodes,
        queuedEvent,
        cancelledEvent,
        startInput,
      };
    },
    async approve(seriesId, now) {
      const s = locked(seriesId);
      if (s.planStatus !== 'proposed') {
        throw new SeriesPlanConflictError(
          `Cannot approve series plan while status is "${s.planStatus}"`,
        );
      }
      if (!s.reviewRun?.passed) {
        throw new SeriesPlanConflictError('Cannot approve series plan before the checklist passes');
      }
      const run = s.activeRunId ? runs.get(s.activeRunId) : undefined;
      if (!s.activeRunId || run?.status !== 'awaiting_approval') {
        throw new SeriesPlanConflictError('No paused run to approve for this series');
      }
      s.planStatus = 'drafting';
      s.updatedAt = new Date(now);
      const { planThreadId, ...series } = clone(s);
      return { series, runId: s.activeRunId, threadId: planThreadId ?? s.activeRunId };
    },
    async beginRetry(seriesId, intent, now) {
      const s = locked(seriesId);
      if (s.planStatus !== 'failed') {
        throw new SeriesPlanConflictError(
          `Cannot retry series plan task while status is "${s.planStatus}"`,
        );
      }
      if (isChecklistExhausted(s)) {
        throw new SeriesPlanConflictError(
          'Checklist did not pass after all review rounds; use Rework Plan instead of Retry',
        );
      }
      if (!s.activeRunId || !s.failedTask) {
        throw new SeriesPlanConflictError('No failed task recorded for this series');
      }
      const threadId = s.planThreadId ?? s.activeRunId;
      const failedTask = s.failedTask;
      // The retry run inherits the failed run's start input (REQ-series-011 M5).
      const failedRunEvents = eventsByRun.get(s.activeRunId) ?? [];
      const startInput = (failedRunEvents[0] as { startInput?: unknown } | undefined)?.startInput;
      // Store the start input in the queued event payload (REQ-series-011 M5, REQ-series-019 M3).
      const queuedEvent = insertRun(intent.runId, intent.traceId, seriesId, now, {
        startInput,
      });
      s.planStatus = 'drafting';
      s.activeRunId = intent.runId;
      s.planThreadId = threadId;
      s.failedTask = null;
      s.failedError = null;
      s.updatedAt = new Date(now);
      const { planThreadId: _thread, ...series } = clone(s);
      return { series, failedTask, threadId, queuedEvent, startInput };
    },
    async failQueuedRun(seriesId, runId, failedTask, failedError, now) {
      const s = seriesMap.get(seriesId);
      if (!s || s.activeRunId !== runId || s.planStatus !== 'drafting') return null;
      const event = append(runId, { type: 'failed', error: failedError, failedTask } as never, now);
      s.planStatus = 'failed';
      s.failedTask = failedTask;
      s.failedError = failedError;
      s.updatedAt = new Date(now);
      return event;
    },
    async revertApprove(seriesId, runId, now) {
      const s = seriesMap.get(seriesId);
      if (!s || s.activeRunId !== runId || s.planStatus !== 'drafting') return;
      s.planStatus = 'proposed';
      s.updatedAt = new Date(now);
    },
    async delete(seriesId, now) {
      const s = locked(seriesId);
      const cancelledEvent = cancelActive(s, 'Series deleted', now ?? new Date(nowMs));
      seriesMap.delete(seriesId);
      const eps = episodesBySeries.get(seriesId) ?? [];
      episodesBySeries.delete(seriesId);
      fieldValues.delete(fvKey(s.channelId, 'series', seriesId));
      for (const ep of eps) fieldValues.delete(fvKey(s.channelId, 'episode', ep.id));
      return { cancelledEvent };
    },
  };

  const channelRepository: ChannelRepository = {
    create: vi.fn(async (channel) => {
      channels.set(channel.id, clone(channel));
    }),
    findById: vi.fn(async (channelId) => {
      const ch = channels.get(channelId);
      return ch ? clone(ch) : null;
    }),
    listAll: vi.fn(async () => Array.from(channels.values()).map(clone)),
    update: vi.fn(async (patch) => {
      const ch = channels.get(patch.id);
      if (ch) channels.set(patch.id, { ...ch, ...clone(patch) });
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
        else stored[k] = clone(v) as string | string[];
      }
      fieldValues.set(key, stored);
      return { ...stored };
    }),
  };

  const runRepository: RunRepository = {
    createRunWithEvent: vi.fn(async (run, initialEvent) => {
      runs.set(run.id, clone(run));
      eventsByRun.set(run.id, [clone(initialEvent)]);
    }),
    findById: vi.fn(async (runId) => {
      const run = runs.get(runId);
      return run ? clone(run) : null;
    }),
    listAll: vi.fn(async () => Array.from(runs.values()).map(clone)),
    listEventsAfter: vi.fn(async (runId, afterSeq) =>
      (eventsByRun.get(runId) ?? []).filter((ev) => afterSeq === undefined || ev.seq > afterSeq),
    ),
    checkHealth: vi.fn(async () => true),
  };

  const enqueueOrFail = async () => {
    if (queue.failWith) throw new Error(queue.failWith);
  };

  const seriesJobQueue: SeriesJobQueue = {
    enqueueSeriesPlanStart: vi.fn(async (payload) => {
      await enqueueOrFail();
      startPayloads.push(clone(payload));
    }),
    enqueueSeriesPlanResume: vi.fn(async (payload) => {
      await enqueueOrFail();
      resumePayloads.push(clone(payload));
    }),
    enqueueSeriesPlanRetry: vi.fn(async (payload) => {
      await enqueueOrFail();
      retryPayloads.push(clone(payload));
    }),
  };

  /** Redis semantics: publishing notifies live subscribers; it stores nothing. */
  const eventBus: EventBus = {
    publishEvent: vi.fn(async (event) => {
      publishedEvents.push(clone(event));
      for (const listener of subscribers.get(event.runId) ?? []) listener(clone(event));
    }),
    publishControl: vi.fn(async (msg) => {
      publishedControls.push(clone(msg));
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

  const seedChannel = (id: string, niche: 'finance' | 'custom'): Channel => {
    const channel: Channel = {
      id,
      name: niche === 'finance' ? 'Anon Analyst' : 'Empty Lab',
      niche,
      description: niche === 'finance' ? 'Plain-English breakdowns of public filings.' : '',
      language: 'English',
      outputPlan: presetPlanForNiche(niche, () => `ot_${seqId++}`),
      fieldDefinitions: [],
      createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs),
    };
    channels.set(id, channel);
    return channel;
  };
  const seedFinanceChannel = (id = 'ch_1') => seedChannel(id, 'finance');
  const seedCustomEmptyChannel = (id = 'ch_custom') => seedChannel(id, 'custom');

  /**
   * Stores a series as given and, when it has an active run, that run with the status its plan
   * status implies (drafting → running, proposed → awaiting_approval, approved → completed,
   * failed → failed), unless `runStatus` says otherwise.
   */
  const seedSeries = (
    id: string,
    series: Series,
    opts: { runStatus?: Run['status']; planThreadId?: string } = {},
  ) => {
    seriesMap.set(id, { ...clone(series), planThreadId: opts.planThreadId ?? series.activeRunId });
    if (series.activeRunId && !runs.has(series.activeRunId)) {
      const status = opts.runStatus ?? RUN_STATUS_FOR_PLAN[series.planStatus];
      const at = new Date(nowMs);
      runs.set(series.activeRunId, {
        id: series.activeRunId,
        status,
        prompt: `series-plan:${id}`,
        createdAt: at,
        updatedAt: at,
      });
      const base = { runId: series.activeRunId, traceId: 't_seed', ts: at.toISOString() };
      const events: AgentEvent[] = [{ ...base, seq: 1, type: 'queued' }];
      if (status !== 'queued') events.push({ ...base, seq: 2, type: 'running' });
      if (status === 'awaiting_approval') {
        events.push({ ...base, seq: 3, type: 'awaiting_approval', prompt: 'Approve' });
      } else if (status === 'completed') {
        events.push({ ...base, seq: 3, type: 'completed' });
      } else if (status === 'failed') {
        events.push({
          ...base,
          seq: 3,
          type: 'failed',
          error: series.failedError ?? 'failed',
          failedTask: series.failedTask ?? undefined,
        });
      } else if (status === 'cancelled') {
        events.push({ ...base, seq: 3, type: 'cancelled' });
      }
      eventsByRun.set(series.activeRunId, events);
    }
  };

  /** What the worker does for an event: append to the run (if not terminal), then publish. */
  const workerEmit = async (
    runId: string,
    partial: Omit<AgentEvent, 'seq' | 'runId' | 'traceId' | 'ts'>,
  ): Promise<AgentEvent | null> => {
    const event = append(runId, partial, new Date(nowMs));
    if (event) await eventBus.publishEvent(event);
    return event;
  };

  /** What a job's compare-and-set series write does (REQ-series-016 M1). */
  const workerWrite = (runId: string, seriesId: string, change: Partial<Series>): boolean => {
    const s = seriesMap.get(seriesId);
    if (!s || s.activeRunId !== runId || s.planStatus !== 'drafting') return false;
    Object.assign(s, clone(change));
    return true;
  };

  const seriesRepository = repository as unknown as SeriesRepository;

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
    repository,
    channels,
    seriesMap,
    episodesBySeries,
    fieldValues,
    runs,
    eventsByRun,
    startPayloads,
    resumePayloads,
    retryPayloads,
    publishedControls,
    publishedEvents,
    queue,
    eventBus,
    seedFinanceChannel,
    seedCustomEmptyChannel,
    seedSeries,
    workerEmit,
    workerWrite,
    lastEvent,
    fvKey,
  };
}

export type SeriesHarness = ReturnType<typeof createSeriesHarness>;

/** A series row with defaults, for seeding. */
export function makeSeries(id: string, overrides: Partial<Series> = {}): Series {
  const at = new Date('2026-11-29T00:00:00.000Z');
  return {
    id,
    channelId: 'ch_1',
    title: `Series ${id}`,
    topic: 'Topic',
    episodeCount: 3,
    planStatus: 'none',
    plan: null,
    reviewRun: null,
    activeRunId: null,
    failedTask: null,
    failedError: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const SAMPLE_PLAN: SeriesPlan = {
  premise: 'Premise',
  promise: 'Promise',
  episodes: [1, 2, 3].map((order) => ({
    order,
    title: `Ep ${order}`,
    question: `Q${order}?`,
    pitch: `P${order}`,
    demand: 'D',
    surprise: 'S',
    cost: 'C',
  })),
};

export const PASSED_REVIEW = {
  passed: true,
  rounds: [{ round: 1, allPassed: true, checks: [{ criterion: 'C1', passed: true, note: 'OK' }] }],
};

export const FAILED_REVIEW = {
  passed: false,
  rounds: [
    {
      round: 3,
      allPassed: false,
      checks: [{ criterion: 'C1', passed: false, note: 'Still failing' }],
    },
  ],
};
