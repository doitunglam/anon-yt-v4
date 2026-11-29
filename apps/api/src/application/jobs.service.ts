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
import type {
  Clock,
  EventBus,
  IdGenerator,
  JobQueue,
  RunRepository,
} from '../domain/ports.js';
import {
  isTerminalEvent,
  isTerminalStatus,
  RunNotFoundError,
  type Run,
} from '../domain/run.js';

export interface JobsServiceDeps {
  runRepository: RunRepository;
  jobQueue: JobQueue;
  eventBus: EventBus;
  idGenerator: IdGenerator;
  clock: Clock;
  version: string;
}

function toJobDto(run: Run): Job {
  return {
    runId: run.id,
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
    return runs.map(toJobDto);
  }

  async *streamJobEvents(
    input: JobEventsInput,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    const run = await this.runRepository.findById(input.runId);
    if (!run) {
      throw new RunNotFoundError(input.runId);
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
    const unsubscribe = await this.eventBus.subscribeRunEvents(
      input.runId,
      (event) => {
        buffer.push(event);
        wake();
      },
    );

    try {
      let lastYieldedSeq = input.afterSeq ?? 0;

      const replayed = await this.runRepository.listEventsAfter(
        input.runId,
        input.afterSeq,
      );

      for (const event of replayed) {
        if (aborted) {
          return;
        }
        if (event.seq <= lastYieldedSeq) {
          continue;
        }
        lastYieldedSeq = event.seq;
        yield event;
        if (isTerminalEvent(event)) {
          return;
        }
      }

      const refreshed = await this.runRepository.findById(input.runId);
      if (
        refreshed &&
        isTerminalStatus(refreshed.status) &&
        !buffer.some((ev) => ev.seq > lastYieldedSeq)
      ) {
        return;
      }

      while (!aborted) {
        while (buffer.length > 0) {
          const event = buffer.shift()!;
          if (event.seq <= lastYieldedSeq) {
            continue;
          }
          lastYieldedSeq = event.seq;
          yield event;
          if (isTerminalEvent(event)) {
            return;
          }
        }

        if (aborted) {
          return;
        }

        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await unsubscribe();
    }
  }

  async approveJob(input: ApproveJobInput): Promise<OkOutput> {
    const run = await this.runRepository.findById(input.runId);
    if (!run) {
      throw new RunNotFoundError(input.runId);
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
