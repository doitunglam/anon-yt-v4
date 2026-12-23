import type { AgentEvent } from '@aio/agent-events';
import type {
  ApproveJobInput,
  CancelJobInput,
  CreateJobInput,
  CreateJobOutput,
  GetJobInput,
  HealthStatus,
  Job,
  JobEventsInput,
  ListJobsOutput,
  OkOutput,
} from '@aio/contract';
import type { Clock, EventBus, IdGenerator, JobQueue, RunRepository } from '../domain/ports.js';
import {
  EpisodeRunManagedOnEpisodePageError,
  PlaybookRunManagedOnPlaybookPageError,
  replacedRunIds,
  RunNotFoundError,
  SeriesRunManagedOnSeriesPageError,
  type Run,
} from '../domain/run.js';
import { streamRunEvents } from './stream-run-events.js';

export interface JobsServiceDeps {
  runRepository: RunRepository;
  jobQueue: JobQueue;
  eventBus: EventBus;
  idGenerator: IdGenerator;
  clock: Clock;
  version: string;
}

function toSubjectDto({ kind, subject }: Run): Partial<Job> {
  if (kind === 'series_plan') {
    return {
      seriesTitle: subject?.seriesTitle ?? null,
      channelName: subject?.channelName ?? null,
    };
  }
  if (kind === 'playbook-move') {
    return { moveName: subject?.moveName ?? null };
  }
  if (kind === 'episode') {
    return {
      seriesId: subject?.seriesId ?? null,
      channelId: subject?.channelId ?? null,
      episodeTitle: subject?.episodeTitle ?? null,
      seriesTitle: subject?.seriesTitle ?? null,
      channelName: subject?.channelName ?? null,
    };
  }
  return {};
}

function toJobDto(run: Run): Job {
  return {
    ...toSubjectDto(run),
    runId: run.id,
    ...(run.kind ? { kind: run.kind } : {}),
    ...(run.kind === 'series_plan'
      ? { seriesId: run.seriesId ?? null, channelId: run.channelId ?? null }
      : {}),
    ...(run.kind === 'playbook-move' ? { moveId: run.moveId ?? null } : {}),
    ...(run.kind === 'episode' ? { episodeId: run.episodeId ?? null } : {}),
    status: run.status,
    prompt: run.prompt,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
  };
}

export class JobsService {
  private readonly runRepository: RunRepository;
  private readonly jobQueue: JobQueue;
  private readonly eventBus: EventBus;
  private readonly idGenerator: IdGenerator;
  private readonly clock: Clock;
  private readonly version: string;

  constructor(deps: JobsServiceDeps) {
    this.runRepository = deps.runRepository;
    this.jobQueue = deps.jobQueue;
    this.eventBus = deps.eventBus;
    this.idGenerator = deps.idGenerator;
    this.clock = deps.clock;
    this.version = deps.version;
  }

  async getHealth(): Promise<HealthStatus> {
    const dbOk = await this.runRepository.checkHealth();
    return {
      status: dbOk ? 'ok' : 'degraded',
      version: this.version,
    };
  }

  async createJob(input: CreateJobInput): Promise<CreateJobOutput> {
    const runId = this.idGenerator.nextRunId();
    const traceId = this.idGenerator.nextTraceId();
    const now = this.clock.now();

    const run: Run = {
      id: runId,
      status: 'queued',
      prompt: input.prompt,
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

    await this.runRepository.createRunWithEvent(run, queuedEvent);
    await this.jobQueue.enqueueStart({
      runId,
      prompt: input.prompt,
      traceId,
    });
    await this.eventBus.publishEvent(queuedEvent);

    return { runId };
  }

  async getJob(input: GetJobInput): Promise<Job> {
    const run = await this.runRepository.findById(input.runId);
    if (!run) {
      throw new RunNotFoundError(input.runId);
    }
    return toJobDto(run);
  }

  async listJobs(): Promise<ListJobsOutput> {
    const runs = await this.runRepository.listAll();
    const replaced = replacedRunIds(runs);
    return runs.map((run) => ({
      ...toJobDto(run),
      ...(replaced.has(run.id) ? { replaced: true } : {}),
    }));
  }

  async *streamJobEvents(
    input: JobEventsInput,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    const run = await this.runRepository.findById(input.runId);
    if (!run) {
      throw new RunNotFoundError(input.runId);
    }

    yield* streamRunEvents(input.runId, input.afterSeq, this.runRepository, this.eventBus, signal);
  }

  async approveJob(input: ApproveJobInput): Promise<OkOutput> {
    const run = await this.runRepository.findById(input.runId);
    if (!run) {
      throw new RunNotFoundError(input.runId);
    }
    if (run.kind === 'series_plan') {
      throw new SeriesRunManagedOnSeriesPageError(input.runId);
    }
    if (run.kind === 'playbook-move') {
      throw new PlaybookRunManagedOnPlaybookPageError(input.runId);
    }
    if (run.kind === 'episode') {
      throw new EpisodeRunManagedOnEpisodePageError(input.runId);
    }

    await this.eventBus.publishControl({
      action: 'approve',
      runId: input.runId,
      approved: input.approved,
      note: input.note,
    });

    await this.jobQueue.enqueueResume({
      runId: input.runId,
      approved: input.approved,
      note: input.note,
    });

    return { ok: true };
  }

  async cancelJob(input: CancelJobInput): Promise<OkOutput> {
    const run = await this.runRepository.findById(input.runId);
    if (!run) {
      throw new RunNotFoundError(input.runId);
    }
    if (run.kind === 'series_plan') {
      throw new SeriesRunManagedOnSeriesPageError(input.runId);
    }
    if (run.kind === 'playbook-move') {
      throw new PlaybookRunManagedOnPlaybookPageError(input.runId);
    }
    if (run.kind === 'episode') {
      throw new EpisodeRunManagedOnEpisodePageError(input.runId);
    }

    await this.eventBus.publishControl({
      action: 'cancel',
      runId: input.runId,
    });

    if (run.status === 'awaiting_approval') {
      await this.jobQueue.enqueueResume({
        runId: input.runId,
        approved: false,
        note: 'Cancelled while awaiting approval',
      });
    }

    return { ok: true };
  }
}
