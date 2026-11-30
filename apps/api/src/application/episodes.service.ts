import type {
  AgentEvent,
  EpisodeResumeJobData,
  EpisodeStartInput,
  RunControlMessage,
} from '@aio/agent-events';
import type {
  ApproveEpisodeOutputInput,
  ApproveEpisodeOutputOutput,
  CancelEpisodeInput,
  CancelEpisodeOutput,
  EpisodeCompositionInput,
  EpisodeCompositionProps,
  EpisodeDetail,
  EpisodeEventsInput,
  GetEpisodeInput,
  ProduceEpisodeInput,
  ProduceEpisodeOutput,
  RetryEpisodeInput,
  RetryEpisodeOutput,
  ReworkEpisodeInput,
  ReworkEpisodeOutput,
} from '@aio/contract';
import {
  DEFAULT_EPISODE_TASK,
  EpisodeNotFoundError,
  EpisodeValidationError,
  fallbackTaskForStep,
} from '../domain/episode.js';
import type {
  Clock,
  EpisodeJobQueue,
  EpisodeRepository,
  EventBus,
  IdGenerator,
  RunRepository,
} from '../domain/ports.js';
import { isTerminalEvent, isTerminalStatus } from '../domain/run.js';

export interface EpisodesServiceDeps {
  episodeRepository: EpisodeRepository;
  episodeJobQueue: EpisodeJobQueue;
  eventBus: EventBus;
  idGenerator: IdGenerator;
  clock: Clock;
  /**
   * The persisted run events an episode's SSE stream replays and tails. Without it (e.g. a test
   * double that has no run store) the stream has no persisted source and ends after replaying
   * nothing.
   */
  runRepository?: RunRepository;
}

/**
 * Owner episode actions are intent-only: each call hands the repository an intent and lets the
 * repository decide under its row lock (REQ-video-019, REQ-video-022). No method here reads the
 * episode before writing it.
 */
export class EpisodesService {
  constructor(private readonly deps: EpisodesServiceDeps) {}

  async get(input: GetEpisodeInput): Promise<EpisodeDetail> {
    const detail = await this.deps.episodeRepository.getDetail(input.episodeId);
    if (!detail) throw new EpisodeNotFoundError(`Episode ${input.episodeId} not found`);
    return detail;
  }

  async produce(input: ProduceEpisodeInput): Promise<ProduceEpisodeOutput> {
    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const started = await this.deps.episodeRepository.beginProduce(
      input.episodeId,
      { runId, traceId },
      this.deps.clock.now(),
    );

    try {
      await this.enqueueAdmit(traceId);
    } catch (error) {
      await this.closeFailedEnqueue(
        input.episodeId,
        runId,
        DEFAULT_EPISODE_TASK,
        error,
      );
      throw error;
    }

    await this.publishQueued(started.queuedEvent);
    return { runId, episode: started.episode };
  }

  async approveOutput(input: ApproveEpisodeOutputInput): Promise<ApproveEpisodeOutputOutput> {
    const approved = await this.deps.episodeRepository.approveOutput(
      input.episodeId,
      input.outputId,
      { note: input.note },
      this.deps.clock.now(),
    );

    if (approved.releasedGate) {
      try {
        await this.enqueueAdmit(this.deps.idGenerator.nextTraceId());
      } catch (error) {
        // The admit was never queued: restore the hold so the episode is never left stuck in
        // `waiting` on a run nobody will resume (REQ-video-019 M4).
        await this.deps.episodeRepository.revertApprove(
          input.episodeId,
          approved.episode.activeRunId ?? '',
          this.deps.clock.now(),
        );
        throw error;
      }
    }

    return { ok: true, episode: approved.episode };
  }

  async rework(input: ReworkEpisodeInput): Promise<ReworkEpisodeOutput> {
    const notes = input.notes.trim();
    if (notes.length === 0) {
      throw new EpisodeValidationError('Rework notes are required');
    }
    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const started = await this.deps.episodeRepository.beginRework(
      input.episodeId,
      { step: input.step, notes, runId, traceId },
      this.deps.clock.now(),
    );

    // The run closure is committed with the episode; publish exactly that event (M2).
    if (started.cancelledEvent) {
      await this.publishEventSafely(started.cancelledEvent);
      await this.publishCancelControl(started.cancelledEvent);
    }

    try {
      await this.enqueueAdmit(traceId);
    } catch (error) {
      await this.closeFailedEnqueue(
        input.episodeId,
        runId,
        fallbackTaskForStep(input.step),
        error,
      );
      throw error;
    }

    await this.publishQueued(started.queuedEvent);
    return { runId, episode: started.episode };
  }

  async retry(input: RetryEpisodeInput): Promise<RetryEpisodeOutput> {
    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const retry = await this.deps.episodeRepository.beginRetry(
      input.episodeId,
      { runId, traceId },
      this.deps.clock.now(),
    );

    try {
      await this.enqueueAdmit(traceId);
    } catch (error) {
      await this.closeFailedEnqueue(input.episodeId, runId, retry.failedTask, error);
      throw error;
    }

    await this.publishQueued(retry.queuedEvent);
    return { runId, failedTask: retry.failedTask };
  }

  async cancel(input: CancelEpisodeInput): Promise<CancelEpisodeOutput> {
    const cancelled = await this.deps.episodeRepository.cancelEpisode(
      input.episodeId,
      this.deps.clock.now(),
    );

    if (cancelled.cancelledEvent) {
      await this.publishEventSafely(cancelled.cancelledEvent);
      await this.publishCancelControl(cancelled.cancelledEvent);
    }

    return { ok: true, episode: cancelled.episode };
  }

  async composition(input: EpisodeCompositionInput): Promise<EpisodeCompositionProps | null> {
    const detail = await this.deps.episodeRepository.getDetail(input.episodeId);
    if (!detail) throw new EpisodeNotFoundError(`Episode ${input.episodeId} not found`);
    return this.deps.episodeRepository.getCompositionProps(input.episodeId);
  }

  async *events(
    input: EpisodeEventsInput,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    const detail = await this.deps.episodeRepository.getDetail(input.episodeId);
    if (!detail) throw new EpisodeNotFoundError(`Episode ${input.episodeId} not found`);
    const runId = detail.activeRunId;
    if (!runId || !this.deps.runRepository) {
      return;
    }
    const runRepository = this.deps.runRepository;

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

    // Subscribe before replaying so an event emitted during replay is never lost.
    const unsubscribe = await this.deps.eventBus.subscribeRunEvents(runId, (event) => {
      buffer.push(event);
      wake();
    });

    try {
      let lastYieldedSeq = input.afterSeq ?? 0;

      const replayed = await runRepository.listEventsAfter(runId, input.afterSeq);
      for (const event of replayed) {
        if (aborted) return;
        if (event.seq <= lastYieldedSeq) continue;
        lastYieldedSeq = event.seq;
        yield event;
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

        // The run ended while the stream was open (cancel, rework, retry): deliver its last
        // events, then end instead of waiting for one that can never come.
        const refreshed = await runRepository.findById(runId);
        if (refreshed && isTerminalStatus(refreshed.status)) {
          const rest = await runRepository.listEventsAfter(runId, lastYieldedSeq);
          for (const event of rest) {
            if (event.seq <= lastYieldedSeq) continue;
            lastYieldedSeq = event.seq;
            yield event;
            if (isTerminalEvent(event)) return;
          }
          return;
        }

        if (aborted) return;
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

  private async enqueueAdmit(traceId: string): Promise<void> {
    await this.deps.episodeJobQueue.enqueueEpisodeAdmit({ traceId });
  }

  /**
   * A failed enqueue after the run was committed must not leave the episode `waiting` on a
   * `queued` run nobody will pick up (REQ-video-019 M4, M5). Keeping the first reason matters:
   * the closest retry keeps it, and the committed `failed` event is published so live SSE ends.
   */
  private async closeFailedEnqueue(
    episodeId: string,
    runId: string,
    failedTask: string,
    error: unknown,
  ): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error);
    const failedError = `Could not queue the job: ${reason}`;
    try {
      const committed = await this.deps.episodeRepository.failQueuedRun(
        episodeId,
        runId,
        failedTask,
        failedError,
        this.deps.clock.now(),
      );
      if (committed.failedEvent) await this.publishEventSafely(committed.failedEvent);
      return;
    } catch {
      // The recording write failed; fall through to the finally-style retry below with the
      // same original reason (never "unknown error").
    }
    try {
      const committed = await this.deps.episodeRepository.failQueuedRun(
        episodeId,
        runId,
        failedTask,
        failedError,
        this.deps.clock.now(),
      );
      if (committed.failedEvent) await this.publishEventSafely(committed.failedEvent);
    } catch {
      // Best-effort: the episode stays as committed and the caller still sees the enqueue error.
    }
  }

  private async publishQueued(event: AgentEvent): Promise<void> {
    await this.publishEventSafely(event);
  }

  private async publishEventSafely(event: AgentEvent): Promise<void> {
    try {
      await this.deps.eventBus.publishEvent(event);
    } catch {
      // Best-effort publish: the event is already committed.
    }
  }

  private async publishCancelControl(event: AgentEvent): Promise<void> {
    const message: RunControlMessage = {
      action: 'cancel',
      runId: event.runId,
      reason: 'Episode cancelled by owner',
    };
    try {
      await this.deps.eventBus.publishControl(message);
    } catch {
      // Best-effort: the runner also observes the terminal run event.
    }
  }
}

export type { EpisodeResumeJobData, EpisodeStartInput };
