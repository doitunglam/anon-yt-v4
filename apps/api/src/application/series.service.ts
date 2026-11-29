import type { AgentEvent, LockedEpisode } from '@aio/agent-events';
import {
  SERIES_EPISODE_COUNT_DEFAULT,
  type ApproveSeriesPlanInput,
  type ApproveSeriesPlanOutput,
  type CreateSeriesInput,
  type DeleteSeriesInput,
  type FieldDefinition,
  type FieldValuesMap,
  type GetSeriesInput,
  type ListSeriesInput,
  type ListSeriesOutput,
  type OkOutput,
  type PlannedEpisode,
  type RetrySeriesPlanTaskInput,
  type RetrySeriesPlanTaskOutput,
  type ReworkSeriesPlanInput,
  type ReworkSeriesPlanOutput,
  type SeriesDetail,
  type SeriesPlanEventsInput,
  type SeriesSummary,
  type StartSeriesPlanInput,
  type StartSeriesPlanOutput,
  type UpdateSeriesInput,
} from '@aio/contract';
import { ChannelNotFoundError, type Channel } from '../domain/channel.js';
import { formatChannelBrief } from '../domain/custom-fields.js';
import { SERIES_PLAN_DEFAULT_CHECKLIST, validateOutputPlan } from '../domain/output-kinds.js';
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
import { isTerminalEvent, isTerminalStatus, type Run } from '../domain/run.js';
import {
  assertCanApprovePlan,
  assertCanRetryPlanTask,
  assertCanStartOrReworkPlan,
  InvalidSeriesInputError,
  SeriesNotFoundError,
  SeriesPlanNotReadyError,
  validateSeriesEpisodeCount,
  validateSeriesTitle,
  validateSeriesTopic,
  type Episode,
  type Series,
} from '../domain/series.js';

export interface SeriesServiceDeps {
  seriesRepository: SeriesRepository;
  channelRepository: ChannelRepository;
  runRepository: RunRepository;
  seriesJobQueue: SeriesJobQueue;
  eventBus: EventBus;
  entityIdGenerator: EntityIdGenerator;
  idGenerator: IdGenerator;
  clock: Clock;
}

function toPlannedEpisodeDto(episode: Episode): PlannedEpisode {
  return {
    id: episode.id,
    seriesId: episode.seriesId,
    channelId: episode.channelId,
    order: episode.order,
    title: episode.title,
    question: episode.question,
    pitch: episode.pitch,
    demand: episode.demand,
    surprise: episode.surprise,
    cost: episode.cost,
    status: episode.status as PlannedEpisode['status'],
    createdAt: episode.createdAt.toISOString(),
    updatedAt: episode.updatedAt.toISOString(),
  };
}

function activeSeriesFieldDefinitions(channel: Channel): FieldDefinition[] {
  return channel.fieldDefinitions.filter((def) => !def.removed && def.level === 'series');
}

function toSeriesDetailDto(
  series: Series,
  channel: Channel,
  episodes: Episode[],
  fieldValues: FieldValuesMap,
): SeriesDetail {
  return {
    id: series.id,
    channelId: series.channelId,
    title: series.title,
    topic: series.topic,
    episodeCount: series.episodeCount,
    planStatus: series.planStatus,
    plan: series.plan,
    reviewRun: series.reviewRun,
    activeRunId: series.activeRunId,
    failedTask: series.failedTask,
    failedError: series.failedError,
    episodes: episodes.map(toPlannedEpisodeDto),
    fieldDefinitions: activeSeriesFieldDefinitions(channel),
    fieldValues,
    createdAt: series.createdAt.toISOString(),
    updatedAt: series.updatedAt.toISOString(),
  };
}

function toSeriesSummaryDto(series: Series, plannedEpisodeCount: number): SeriesSummary {
  return {
    id: series.id,
    channelId: series.channelId,
    title: series.title,
    topic: series.topic,
    episodeCount: series.episodeCount,
    planStatus: series.planStatus,
    plannedEpisodeCount,
    activeRunId: series.activeRunId,
    failedTask: series.failedTask,
    createdAt: series.createdAt.toISOString(),
    updatedAt: series.updatedAt.toISOString(),
  };
}

function formatBriefString(channel: Channel): string {
  const briefObj = formatChannelBrief(channel);
  return Object.entries(briefObj)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
}

function projectScopedCustomFields(
  definitions: readonly FieldDefinition[],
  seriesValues: FieldValuesMap,
  channelValues: FieldValuesMap,
  outputTypeId: string,
): Record<string, string> {
  const projected: Record<string, string> = {};

  for (const def of definitions) {
    if (def.removed) continue;
    if (!def.givenTo.includes(outputTypeId)) continue;

    const source =
      def.level === 'series' ? seriesValues : def.level === 'channel' ? channelValues : undefined;
    if (!source) continue;

    const raw = source[def.key];
    if (raw === undefined) continue;

    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed.length > 0) {
        projected[def.key] = trimmed;
      }
    } else if (Array.isArray(raw)) {
      const nonEmpty = raw.map((line) => line.trim()).filter((line) => line.length > 0);
      if (nonEmpty.length > 0) {
        projected[def.key] = nonEmpty.join('\n');
      }
    }
  }

  return projected;
}

export class SeriesService {
  constructor(private readonly deps: SeriesServiceDeps) {}

  async listSeries(input: ListSeriesInput): Promise<ListSeriesOutput> {
    await this.requireChannel(input.channelId);
    const items = await this.deps.seriesRepository.listByChannel(input.channelId);
    const counts = await this.deps.seriesRepository.countPlannedEpisodesBySeriesIds(
      items.map((s) => s.id),
    );
    return items.map((s) => toSeriesSummaryDto(s, counts.get(s.id) ?? 0));
  }

  async createSeries(input: CreateSeriesInput): Promise<SeriesDetail> {
    const channel = await this.requireChannel(input.channelId);
    const title = validateSeriesTitle(input.title);
    const topic = validateSeriesTopic(input.topic ?? '');
    const episodeCount = validateSeriesEpisodeCount(
      input.episodeCount ?? SERIES_EPISODE_COUNT_DEFAULT,
    );
    const now = this.deps.clock.now();

    const series: Series = {
      id: this.deps.entityIdGenerator.nextId(),
      channelId: channel.id,
      title,
      topic,
      episodeCount,
      planStatus: 'none',
      plan: null,
      reviewRun: null,
      activeRunId: null,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.seriesRepository.create(series);
    return toSeriesDetailDto(series, channel, [], {});
  }

  async getSeries(input: GetSeriesInput): Promise<SeriesDetail> {
    const series = await this.requireSeries(input.seriesId);
    const [channel, episodes, fieldValues] = await Promise.all([
      this.requireChannel(series.channelId),
      this.deps.seriesRepository.listEpisodes(series.id),
      this.deps.channelRepository.getFieldValues(series.channelId, 'series', series.id),
    ]);
    return toSeriesDetailDto(series, channel, episodes, fieldValues);
  }

  async updateSeries(input: UpdateSeriesInput): Promise<SeriesDetail> {
    const existing = await this.requireSeries(input.seriesId);
    const title = input.title !== undefined ? validateSeriesTitle(input.title) : existing.title;
    const topic = input.topic !== undefined ? validateSeriesTopic(input.topic) : existing.topic;
    const episodeCount =
      input.episodeCount !== undefined
        ? validateSeriesEpisodeCount(input.episodeCount)
        : existing.episodeCount;

    const updated: Series = {
      ...existing,
      title,
      topic,
      episodeCount,
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.seriesRepository.update(updated);
    const [channel, episodes, fieldValues] = await Promise.all([
      this.requireChannel(updated.channelId),
      this.deps.seriesRepository.listEpisodes(updated.id),
      this.deps.channelRepository.getFieldValues(updated.channelId, 'series', updated.id),
    ]);
    return toSeriesDetailDto(updated, channel, episodes, fieldValues);
  }

  async deleteSeries(input: DeleteSeriesInput): Promise<OkOutput> {
    const existing = await this.deps.seriesRepository.findById(input.seriesId);
    if (!existing) {
      throw new SeriesNotFoundError(input.seriesId);
    }

    if (
      existing.activeRunId &&
      (existing.planStatus === 'drafting' || existing.planStatus === 'proposed')
    ) {
      await this.deps.eventBus.publishControl({
        action: 'cancel',
        runId: existing.activeRunId,
        reason: 'Series deleted',
      });
    }

    const deleted = await this.deps.seriesRepository.delete(input.seriesId);
    if (!deleted) {
      throw new SeriesNotFoundError(input.seriesId);
    }
    return { ok: true };
  }

  async startPlan(input: StartSeriesPlanInput): Promise<StartSeriesPlanOutput> {
    const series = await this.requireSeries(input.seriesId);
    const channel = await this.requireChannel(series.channelId);

    assertCanStartOrReworkPlan(series);
    const seriesPlanType = this.assertChannelReadyForSeriesPlan(channel);

    return this.enqueuePlanRun({
      series,
      channel,
      seriesPlanType,
      mode: 'initial',
      lockedEpisodes: [],
    });
  }

  async approvePlan(input: ApproveSeriesPlanInput): Promise<ApproveSeriesPlanOutput> {
    const series = await this.requireSeries(input.seriesId);
    const runId = assertCanApprovePlan(series);

    const updated: Series = {
      ...series,
      planStatus: 'drafting',
      failedTask: null,
      failedError: null,
      updatedAt: this.deps.clock.now(),
    };
    await this.deps.seriesRepository.update(updated);

    await this.deps.seriesJobQueue.enqueueSeriesPlanResume({
      runId,
      seriesId: series.id,
      approved: true,
      note: input.note,
    });

    return { ok: true, runId };
  }

  async reworkPlan(input: ReworkSeriesPlanInput): Promise<ReworkSeriesPlanOutput> {
    const series = await this.requireSeries(input.seriesId);
    const channel = await this.requireChannel(series.channelId);

    const trimmedNotes = input.notes.trim();
    if (trimmedNotes.length === 0) {
      throw new InvalidSeriesInputError('Rework notes are required');
    }

    assertCanStartOrReworkPlan(series);
    const seriesPlanType = this.assertChannelReadyForSeriesPlan(channel);

    if (series.planStatus === 'proposed' && series.activeRunId) {
      await this.deps.eventBus.publishControl({
        action: 'cancel',
        runId: series.activeRunId,
        reason: 'Rework requested by owner',
      });
    }

    const existingEpisodes = await this.deps.seriesRepository.listEpisodes(series.id);
    const lockedEpisodes: LockedEpisode[] = existingEpisodes
      .filter((ep) => ep.status !== 'planned')
      .map((ep) => ({
        id: ep.id,
        order: ep.order,
        title: ep.title,
        question: ep.question,
        status: ep.status,
      }));

    return this.enqueuePlanRun({
      series,
      channel,
      seriesPlanType,
      mode: 'rework',
      ownerNotes: trimmedNotes,
      lockedEpisodes,
    });
  }

  async retryPlanTask(input: RetrySeriesPlanTaskInput): Promise<RetrySeriesPlanTaskOutput> {
    const series = await this.requireSeries(input.seriesId);
    const { runId, failedTask } = assertCanRetryPlanTask(series);

    const updated: Series = {
      ...series,
      planStatus: 'drafting',
      failedTask: null,
      failedError: null,
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.seriesRepository.update(updated);
    await this.deps.seriesJobQueue.enqueueSeriesPlanRetry({
      runId,
      seriesId: series.id,
      failedTask,
    });

    return { runId, failedTask };
  }

  async *streamPlanEvents(
    input: SeriesPlanEventsInput,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    const series = await this.requireSeries(input.seriesId);
    const runId = series.activeRunId;
    if (!runId) {
      return;
    }

    const buffer: AgentEvent[] = [];
    let notify: (() => void) | null = null;
    let aborted = signal?.aborted ?? false;

    const wake = () => {
      const fn = notify;
      notify = null;
      fn?.();
    };

    const onAbort = () => {
      aborted = true;
      wake();
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    // Subscribe before replaying from Postgres to avoid missing events emitted during replay.
    const unsubscribe = await this.deps.eventBus.subscribeRunEvents(runId, (event) => {
      buffer.push(event);
      wake();
    });

    try {
      let lastYieldedSeq = input.afterSeq ?? 0;

      const replayed = await this.deps.runRepository.listEventsAfter(runId, input.afterSeq);
      const refreshed = await this.deps.runRepository.findById(runId);
      const isActiveRun =
        series.planStatus === 'drafting' ||
        (refreshed !== null && !isTerminalStatus(refreshed.status));

      for (let idx = 0; idx < replayed.length; idx += 1) {
        const event = replayed[idx]!;
        if (aborted) return;
        if (event.seq <= lastYieldedSeq) continue;
        lastYieldedSeq = event.seq;
        yield event;
        const isLastReplayed = idx === replayed.length - 1;
        if (isTerminalEvent(event) && isLastReplayed && !isActiveRun) {
          return;
        }
      }

      if (
        !isActiveRun &&
        refreshed &&
        isTerminalStatus(refreshed.status) &&
        !buffer.some((ev) => ev.seq > lastYieldedSeq)
      ) {
        return;
      }

      while (!aborted) {
        while (buffer.length > 0) {
          const event = buffer.shift()!;
          if (event.seq <= lastYieldedSeq) continue;
          lastYieldedSeq = event.seq;
          yield event;
          if (isTerminalEvent(event)) return;
        }

        if (aborted) return;

        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await unsubscribe();
    }
  }

  private async enqueuePlanRun(params: {
    series: Series;
    channel: Channel;
    seriesPlanType: Channel['outputPlan']['types'][number];
    mode: 'initial' | 'rework';
    ownerNotes?: string;
    lockedEpisodes: LockedEpisode[];
  }): Promise<StartSeriesPlanOutput> {
    const { series, channel, seriesPlanType, mode, ownerNotes, lockedEpisodes } = params;
    const [seriesFieldValues, channelFieldValues, episodes] = await Promise.all([
      this.deps.channelRepository.getFieldValues(channel.id, 'series', series.id),
      this.deps.channelRepository.getFieldValues(channel.id, 'channel', channel.id),
      this.deps.seriesRepository.listEpisodes(series.id),
    ]);

    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const now = this.deps.clock.now();

    const run: Run = {
      id: runId,
      status: 'queued',
      prompt: `series-plan:${series.id}`,
      createdAt: now,
      updatedAt: now,
    };

    const queuedEvent: AgentEvent = {
      runId,
      seq: 1,
      traceId,
      ts: now.toISOString(),
      type: 'queued',
    };

    await this.deps.runRepository.createRunWithEvent(run, queuedEvent);

    const updated: Series = {
      ...series,
      planStatus: 'drafting',
      reviewRun: null,
      activeRunId: runId,
      failedTask: null,
      failedError: null,
      updatedAt: now,
    };
    await this.deps.seriesRepository.update(updated);

    const checklist =
      seriesPlanType.checklist.length > 0
        ? [...seriesPlanType.checklist]
        : [...SERIES_PLAN_DEFAULT_CHECKLIST];

    const customFields = projectScopedCustomFields(
      channel.fieldDefinitions,
      seriesFieldValues,
      channelFieldValues,
      seriesPlanType.id,
    );

    await this.deps.seriesJobQueue.enqueueSeriesPlanStart({
      runId,
      seriesId: series.id,
      channelId: channel.id,
      title: series.title,
      topic: series.topic,
      episodeCount: series.episodeCount,
      channelBrief: formatBriefString(channel),
      customFields,
      planBrief: seriesPlanType.brief,
      checklist,
      approver: seriesPlanType.approver,
      mode,
      ownerNotes,
      previousPlan: series.plan,
      lockedEpisodes,
      maxRounds: 3,
      traceId,
    });

    await this.deps.eventBus.publishEvent(queuedEvent);

    return {
      runId,
      series: toSeriesDetailDto(updated, channel, episodes, seriesFieldValues),
    };
  }

  private assertChannelReadyForSeriesPlan(channel: Channel) {
    const planValidation = validateOutputPlan(channel.outputPlan, channel.fieldDefinitions);
    if (!planValidation.valid) {
      throw new SeriesPlanNotReadyError(
        planValidation.refusal ?? 'Channel output plan is not ready',
      );
    }
    const seriesPlanType = channel.outputPlan.types.find((t) => t.kind === 'series-plan');
    if (!seriesPlanType) {
      throw new SeriesPlanNotReadyError('No Series plan');
    }
    return seriesPlanType;
  }

  private async requireChannel(channelId: string): Promise<Channel> {
    const channel = await this.deps.channelRepository.findById(channelId);
    if (!channel) {
      throw new ChannelNotFoundError(channelId);
    }
    return channel;
  }

  private async requireSeries(seriesId: string): Promise<Series> {
    const series = await this.deps.seriesRepository.findById(seriesId);
    if (!series) {
      throw new SeriesNotFoundError(seriesId);
    }
    return series;
  }
}
