import type {
  AgentEvent,
  LockedEpisode,
  SeriesPlanStartJobData,
  SeriesPlanStartInput,
} from '@aio/agent-events';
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
import type {
  ChannelRepository,
  Clock,
  EntityIdGenerator,
  EventBus,
  IdGenerator,
  PlanRunStarted,
  RunRepository,
  SeriesJobQueue,
  SeriesMetadataPatch,
  SeriesRepository,
} from '../domain/ports.js';
import { isTerminalEvent, isTerminalStatus } from '../domain/run.js';
import {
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
    // Validate the caller's intent before the write; the repository decides from the locked row
    // and writes only the metadata it names (REQ-series-001 M4, N2).
    const patch: SeriesMetadataPatch = {};
    if (input.title !== undefined) patch.title = validateSeriesTitle(input.title);
    if (input.topic !== undefined) patch.topic = validateSeriesTopic(input.topic);
    if (input.episodeCount !== undefined) {
      patch.episodeCount = validateSeriesEpisodeCount(input.episodeCount);
    }

    const updated = await this.deps.seriesRepository.updateMetadata(
      input.seriesId,
      patch,
      this.deps.clock.now(),
    );
    const [channel, episodes, fieldValues] = await Promise.all([
      this.requireChannel(updated.channelId),
      this.deps.seriesRepository.listEpisodes(updated.id),
      this.deps.channelRepository.getFieldValues(updated.channelId, 'series', updated.id),
    ]);
    return toSeriesDetailDto(updated, channel, episodes, fieldValues);
  }

  async deleteSeries(input: DeleteSeriesInput): Promise<OkOutput> {
    const { cancelledEvent } = await this.deps.seriesRepository.delete(
      input.seriesId,
      this.deps.clock.now(),
    );
    if (cancelledEvent) {
      await this.deps.eventBus.publishEvent(cancelledEvent);
      await this.deps.eventBus.publishControl({
        action: 'cancel',
        runId: cancelledEvent.runId,
        reason: 'Series deleted',
      });
    }
    return { ok: true };
  }

  async startPlan(input: StartSeriesPlanInput): Promise<StartSeriesPlanOutput> {
    const runId = await this.freshRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const started = await this.deps.seriesRepository.beginPlanRun(
      input.seriesId,
      { mode: 'initial', runId, traceId },
      this.deps.clock.now(),
    );
    return this.publishPlanRun(started, runId, traceId);
  }

  async approvePlan(input: ApproveSeriesPlanInput): Promise<ApproveSeriesPlanOutput> {
    const approved = await this.deps.seriesRepository.approve(
      input.seriesId,
      this.deps.clock.now(),
    );

    try {
      await this.deps.seriesJobQueue.enqueueSeriesPlanResume({
        runId: approved.runId,
        seriesId: input.seriesId,
        approved: true,
        note: input.note,
        threadId: approved.threadId,
      });
    } catch (error) {
      // The resume was never queued: back to `proposed`, never left approving
      // (REQ-series-017 M4).
      await this.deps.seriesRepository.revertApprove(
        input.seriesId,
        approved.runId,
        this.deps.clock.now(),
      );
      throw error;
    }

    return { ok: true, runId: approved.runId };
  }

  async reworkPlan(input: ReworkSeriesPlanInput): Promise<ReworkSeriesPlanOutput> {
    const trimmedNotes = input.notes.trim();
    if (trimmedNotes.length === 0) {
      throw new InvalidSeriesInputError('Rework notes are required');
    }

    const runId = await this.freshRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const started = await this.deps.seriesRepository.beginPlanRun(
      input.seriesId,
      { mode: 'rework', runId, traceId, ownerNotes: trimmedNotes },
      this.deps.clock.now(),
    );
    return this.publishPlanRun(started, runId, traceId);
  }

  async retryPlanTask(input: RetrySeriesPlanTaskInput): Promise<RetrySeriesPlanTaskOutput> {
    const runId = await this.freshRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const retry = await this.deps.seriesRepository.beginRetry(
      input.seriesId,
      { runId, traceId },
      this.deps.clock.now(),
    );

    let enqueued = false;
    let firstErrorMessage: string | null = null;

    try {
      await this.deps.seriesJobQueue.enqueueSeriesPlanRetry({
        runId,
        seriesId: input.seriesId,
        failedTask: retry.failedTask,
        threadId: retry.threadId,
        startInput: retry.startInput,
      });
      enqueued = true;
    } catch (error) {
      firstErrorMessage = error instanceof Error ? error.message : String(error);
      try {
        const failedEvent = await this.deps.seriesRepository.failQueuedRun(
          input.seriesId,
          runId,
          retry.failedTask,
          `Could not queue the job: ${firstErrorMessage}`,
          this.deps.clock.now(),
        );
        if (failedEvent) await this.deps.eventBus.publishEvent(failedEvent);
      } catch {
        // If recording the failure fails, we still throw the original enqueue error.
        // The finally block will retry the recording with the same reason.
      }
      throw error;
    } finally {
      // REQ-series-017 M7, M8, N5, N6: keep the first failure's reason; if recording it fails,
      // retry with that same reason (log the recording failure), never replace it with "unknown
      // error". The failed event committed by the cleanup retry is published to the event bus so
      // live streamPlanEvents subscribers terminate.
      if (!enqueued && firstErrorMessage !== null) {
        try {
          const failedEvent = await this.deps.seriesRepository.failQueuedRun(
            input.seriesId,
            runId,
            retry.failedTask,
            `Could not queue the job: ${firstErrorMessage}`,
            this.deps.clock.now(),
          );
          if (failedEvent) {
            try {
              await this.deps.eventBus.publishEvent(failedEvent);
            } catch {
              // Best-effort publish; the event is already committed.
            }
          }
        } catch {
          // Ignore errors in the cleanup retry; the original error will be thrown.
        }
      }
    }

    await this.deps.eventBus.publishEvent(retry.queuedEvent);
    return { runId, failedTask: retry.failedTask };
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
      for (const event of replayed) {
        if (aborted) return;
        if (event.seq <= lastYieldedSeq) continue;
        lastYieldedSeq = event.seq;
        yield event;
        // A terminal event is always last; the stream of that run is done.
        if (isTerminalEvent(event)) return;
      }

      while (!aborted) {
        while (buffer.length > 0) {
          const event = buffer.shift()!;
          if (event.seq <= lastYieldedSeq) continue;
          lastYieldedSeq = event.seq;
          yield event;
          if (isTerminalEvent(event)) return;
        }

        // The run ended while its stream was open (rework, delete): end with its last event
        // instead of waiting for one that can never come (REQ-series-010 M3, N2).
        const refreshed = await this.deps.runRepository.findById(runId);
        if (refreshed && isTerminalStatus(refreshed.status)) {
          // The run ended while this stream was open: deliver its last events (the terminal one
          // included) and only then end (REQ-series-010 M3, N2).
          const rest = await this.deps.runRepository.listEventsAfter(runId, lastYieldedSeq);
          for (const event of rest) {
            if (event.seq <= lastYieldedSeq) continue;
            lastYieldedSeq = event.seq;
            yield event;
            if (isTerminalEvent(event)) return;
          }
          return;
        }

        if (aborted) return;
        // An event may have arrived while we were reading the run; never wait with it buffered.
        if (buffer.length > 0) continue;

        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await unsubscribe();
    }
  }

  /**
   * A run id that no stored run uses. Every attempt is a new run (REQ-series-011 M2); a
   * generated id is never reused, even when a caller seeded a row with that exact id.
   */
  private async freshRunId(): Promise<string> {
    for (;;) {
      const candidate = this.deps.idGenerator.nextRunId();
      const existing = await this.deps.runRepository.findById(candidate);
      if (!existing) return candidate;
    }
  }

  /**
   * Publishes a plan run the repository already committed: enqueues the job, emits the `queued`
   * event (and the superseded run's `cancelled` event). A failed enqueue closes the run in the
   * database instead of leaving the series drafting (REQ-series-017 M2, M4).
   * Uses the startInput returned from beginPlanRun/beginRetry (built inside the transaction,
   * REQ-series-011 M5) to build the job payload, avoiding any re-reads that could diverge.
   */
  private async publishPlanRun(
    started: PlanRunStarted,
    runId: string,
    traceId: string,
  ): Promise<StartSeriesPlanOutput> {
    const { series, channel } = started;
    const seriesPlanType = channel.outputPlan.types.find((t) => t.kind === 'series-plan');
    if (!seriesPlanType) {
      throw new SeriesPlanNotReadyError('No Series plan');
    }

    let enqueued = false;
    let firstErrorMessage: string | null = null;

    try {
      // Build the job payload from the startInput that was already stored inside the
      // beginPlanRun/beginRetry transaction (REQ-series-011 M5, 019 M3).
      // The startInput already contains all fields needed for the job payload.
      const startInput = started.startInput as SeriesPlanStartInput;
      const payload: Omit<SeriesPlanStartJobData, 'kind'> = {
        runId,
        seriesId: series.id,
        channelId: channel.id,
        title: startInput.title,
        topic: startInput.topic,
        episodeCount: startInput.episodeCount,
        channelBrief: startInput.channelBrief,
        customFields: startInput.customFields,
        planBrief: startInput.planBrief,
        checklist: startInput.checklist,
        approver: startInput.approver,
        mode: startInput.mode,
        ownerNotes: startInput.ownerNotes,
        previousPlan: startInput.previousPlan,
        lockedEpisodes: startInput.lockedEpisodes as LockedEpisode[],
        maxRounds: startInput.maxRounds,
        traceId,
      };

      await this.deps.seriesJobQueue.enqueueSeriesPlanStart(payload);
      enqueued = true;
    } catch (error) {
      firstErrorMessage = error instanceof Error ? error.message : String(error);
      try {
        const failedEvent = await this.deps.seriesRepository.failQueuedRun(
          series.id,
          runId,
          'series.plan.draft',
          `Could not queue the job: ${firstErrorMessage}`,
          this.deps.clock.now(),
        );
        if (failedEvent) await this.deps.eventBus.publishEvent(failedEvent);
      } catch {
        // If recording the failure fails, we still throw the original enqueue error.
        // The finally block will retry the recording with the same reason.
      }
      // The old run was already cancelled even if enqueueing the replacement failed. Try the
      // event and control independently, keeping the queue error as the action's result.
      if (started.cancelledEvent) {
        try {
          await this.deps.eventBus.publishEvent(started.cancelledEvent);
        } catch {
          // The cancellation is stored; still attempt the control.
        }
        try {
          await this.deps.eventBus.publishControl({
            action: 'cancel',
            runId: started.cancelledEvent.runId,
            reason: 'Rework requested by owner',
          });
        } catch {
          // Keep the original queue error.
        }
      }
      throw error;
    } finally {
      // If anything after the commit (including reads for the payload) threw before a successful
      // enqueue, the run must be failed so the series is never left drafting on a queued run
      // without a job (REQ-series-017 M6).
      // REQ-series-017 M7, M8, N5, N6: keep the first failure's reason; if recording it fails,
      // retry with that same reason (log the recording failure), never replace it with "unknown
      // error". The failed event committed by the cleanup retry is published to the event bus so
      // live streamPlanEvents subscribers terminate.
      if (!enqueued && firstErrorMessage !== null) {
        try {
          const failedEvent = await this.deps.seriesRepository.failQueuedRun(
            series.id,
            runId,
            'series.plan.draft',
            `Could not queue the job: ${firstErrorMessage}`,
            this.deps.clock.now(),
          );
          if (failedEvent) {
            try {
              await this.deps.eventBus.publishEvent(failedEvent);
            } catch {
              // Best-effort publish; the event is already committed.
            }
          }
        } catch {
          // Ignore errors in the cleanup retry; the original error will be thrown.
        }
      }
    }

    if (started.cancelledEvent) {
      await this.deps.eventBus.publishEvent(started.cancelledEvent);
      await this.deps.eventBus.publishControl({
        action: 'cancel',
        runId: started.cancelledEvent.runId,
        reason: 'Rework requested by owner',
      });
    }
    await this.deps.eventBus.publishEvent(started.queuedEvent);

    // We still need episodes and field values for the response DTO.
    const [seriesFieldValues, _channelFieldValues, episodes] = await Promise.all([
      this.deps.channelRepository.getFieldValues(channel.id, 'series', series.id),
      this.deps.channelRepository.getFieldValues(channel.id, 'channel', channel.id),
      this.deps.seriesRepository.listEpisodes(series.id),
    ]);

    return {
      runId,
      series: toSeriesDetailDto(series, channel, episodes, seriesFieldValues),
    };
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
