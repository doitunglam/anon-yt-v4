import {
  AGENT_JOBS_QUEUE,
  ASSISTANT_TURN_JOB,
  AssistantTurnJobDataSchema,
  EPISODE_ADMIT_JOB,
  EPISODE_RESUME_JOB,
  EPISODE_RETRY_JOB,
  EPISODE_START_JOB,
  EPISODE_SWEEP_JOB,
  EpisodeJobDataSchema,
  parseRedisConnection,
} from '@aio/agent-events';
import { SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api';
import {
  GRAPH_VERSION,
  buildGraph,
  createPostgresCheckpointer,
  type DomainAgentObserver,
  type ManagedPostgresCheckpointer,
} from '@aio/domain-agent';
import { Queue, QueueEvents, Worker, type Job } from 'bullmq';
import pg from 'pg';
import type { Logger } from 'pino';
import type { WorkerConfig } from '../bootstrap/config.js';
import { waitForPostgres } from '../bootstrap/db-ready.js';
import { getLogger } from '../bootstrap/telemetry.js';
import { handleEpisodeAdmitJob } from '../episode-admission.js';
import {
  failAbandonedEpisodeRun,
  handleEpisodeProductionJob,
} from '../episode-production-handler.js';
import { handleEpisodeSweepJob } from '../episode-sweeper.js';
import {
  failAbandonedTurn as failAbandonedAssistantTurn,
  handleAssistantTurnJob,
} from '../assistant-turn-handler.js';
import { AssistantTurnStore } from '../assistant-turn-store.js';
import { createOrpcAssistantToolPort } from '../orpc-assistant-tool-port.js';
import { createOrpcPlaybookPort } from '../orpc-playbook-port.js';
import {
  closeAbandonedPlaybookMoveRun,
  isPlaybookMoveJob,
  runPlaybookMoveJob,
  type PlaybookMoveJobDeps,
} from '../playbook-move-job.js';
import { PlaybookMoveStore } from '../playbook-move-store.js';
import {
  closeAbandonedSeriesPlanRun,
  isSeriesPlanJob,
  runSeriesPlanJob,
  seriesPlanWorkerOptions,
  type SeriesPlanJobDeps,
} from '../series-plan/series-plan-job.js';
import { SeriesPlanStore } from '../series-plan/series-plan-store.js';
import { RunControlListener } from './control-listener.js';
import { RunEventStore } from './event-store.js';
import { isResumeJob, runResumeJob, runStartJob } from './run-job.js';
import type { RunJobDeps, WorkerRunGraph } from './run-job-types.js';

const tracer = trace.getTracer('@aio/worker');

function extractParentContext(carrier: { traceparent?: string; tracestate?: string }) {
  return propagation.extract(context.active(), carrier);
}

const EPISODE_JOB_KINDS = new Set<string>([
  EPISODE_ADMIT_JOB,
  EPISODE_START_JOB,
  EPISODE_RESUME_JOB,
  EPISODE_RETRY_JOB,
  EPISODE_SWEEP_JOB,
]);

function isEpisodeJob(job: Job): boolean {
  const rawKind =
    typeof job.data === 'object' && job.data !== null && 'kind' in job.data
      ? (job.data as { kind?: unknown }).kind
      : undefined;
  return (
    (typeof rawKind === 'string' && EPISODE_JOB_KINDS.has(rawKind)) ||
    EPISODE_JOB_KINDS.has(job.name)
  );
}

function isAssistantJob(job: Job): boolean {
  const rawKind =
    typeof job.data === 'object' && job.data !== null && 'kind' in job.data
      ? (job.data as { kind?: unknown }).kind
      : undefined;
  return rawKind === ASSISTANT_TURN_JOB || job.name === ASSISTANT_TURN_JOB;
}

export interface AgentWorkerHandle {
  worker: Worker;
  close(): Promise<void>;
}

/**
 * Builds the dependencies one job run needs from the process's real adapters.
 * Kept apart from the job runner (`run-job.ts`) so the unit tests can drive the
 * start/resume/interrupt/abort paths through doubles instead of Redis and Postgres.
 */
export function createRunJobDeps(options: {
  config: WorkerConfig;
  eventStore: RunEventStore;
  controlListener: RunControlListener;
  checkpointer: ManagedPostgresCheckpointer;
  logger: Logger;
}): RunJobDeps {
  const { config, eventStore, controlListener, checkpointer, logger } = options;

  return {
    eventStore,
    controlListener,
    graphFactory: (observer: DomainAgentObserver, stepDelayMs: number): WorkerRunGraph =>
      buildGraph(checkpointer.checkpointer, { observer, stepDelayMs }),
    workerId: config.workerId,
    stepDelayMs: config.stepDelayMs,
    logger,
  };
}

export async function startAgentWorker(config: WorkerConfig): Promise<AgentWorkerHandle> {
  const managedCheckpointer: ManagedPostgresCheckpointer = createPostgresCheckpointer(
    config.databaseUrl,
    'langgraph',
  );
  const appPool = new pg.Pool({ connectionString: config.databaseUrl });
  // The API owns the schema (`pnpm db:migrate`); in a fresh environment the
  // database may still be created and migrated while the worker boots, so wait
  // for both instead of crashing (see `db-ready.ts`).
  await waitForPostgres(
    async () => {
      await managedCheckpointer.setup();
      await appPool.query('SELECT 1 FROM runs LIMIT 0');
    },
    {
      timeoutMs: config.dbReadyTimeoutMs,
      onRetry: (error, attempt) => {
        getLogger().info(
          {
            attempt,
            error: error instanceof Error ? error.message : String(error),
          },
          'waiting for the database (it is created and migrated by pnpm db:migrate)',
        );
      },
    },
  );

  const eventStore = new RunEventStore(appPool, config.redisUrl);
  const seriesPlanStore = new SeriesPlanStore(appPool);
  const playbookMoveStore = new PlaybookMoveStore(appPool);
  const episodePlaybookPort = config.apiUrl ? createOrpcPlaybookPort(config.apiUrl) : undefined;
  const assistantToolPort = config.apiUrl
    ? createOrpcAssistantToolPort(config.apiUrl)
    : undefined;
  const controlListener = new RunControlListener(config.redisUrl);
  const logger = getLogger();
  const assistantTurnStore = new AssistantTurnStore(appPool, (event) => eventStore.publish(event));

  const deps = createRunJobDeps({
    config,
    eventStore,
    controlListener,
    checkpointer: managedCheckpointer,
    logger,
  });

  const seriesPlanDeps: SeriesPlanJobDeps = {
    checkpointer: managedCheckpointer.checkpointer,
    eventStore,
    seriesPlanStore,
    controlListener,
    workerId: config.workerId,
    logger,
  };

  const playbookMoveDeps: PlaybookMoveJobDeps = {
    checkpointer: managedCheckpointer.checkpointer,
    eventStore,
    playbookMoveStore,
    controlListener,
    workerId: config.workerId,
    stepDelayMs: config.stepDelayMs,
    logger,
  };

  const enqueueEpisodeJob = async (
    name: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    const runId = typeof payload.runId === 'string' ? payload.runId : 'episode';
    const delay =
      name === EPISODE_RESUME_JOB && payload.recheck === true ? config.episodeOutsidePollMs : 0;
    const suffix =
      name === EPISODE_START_JOB
        ? 'episode-start'
        : name === EPISODE_RESUME_JOB
          ? payload.recheck === true
            ? `episode-outside-${String(payload.outsideCount ?? 1)}`
            : `episode-resume-${String(payload.step ?? 'gate')}`
          : name === EPISODE_RETRY_JOB
            ? `episode-retry-${String(payload.retryCount ?? 1)}`
            : `episode-${name}`;
    await jobQueue.add(name, payload, {
      jobId: `${runId}-${suffix}`,
      removeOnComplete: true,
      ...(delay > 0 ? { delay } : {}),
    });
  };

  const enqueueAdmit = async (): Promise<void> => {
    await jobQueue.add(
      EPISODE_ADMIT_JOB,
      { kind: EPISODE_ADMIT_JOB },
      { jobId: 'episode-admit', removeOnComplete: true, removeOnFail: true },
    );
  };

  const handleEpisodeJob = async (job: Job): Promise<void> => {
    const payload = EpisodeJobDataSchema.parse(job.data);
    const spanName = `worker.job.${payload.kind}`;
    const parentCtx = extractParentContext(
      payload as { traceparent?: string; tracestate?: string },
    );

    await context.with(parentCtx, () =>
      tracer.startActiveSpan(
        spanName,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': AGENT_JOBS_QUEUE,
            'aio.job_kind': payload.kind,
            'aio.worker_id': config.workerId,
          },
        },
        async (span) => {
          try {
            if (payload.kind === EPISODE_ADMIT_JOB) {
              await handleEpisodeAdmitJob({ pool: appPool, enqueueJob: enqueueEpisodeJob });
              return;
            }
            if (payload.kind === EPISODE_SWEEP_JOB) {
              await handleEpisodeSweepJob({
                pool: appPool,
                enqueueJob: enqueueEpisodeJob,
                enqueueAdmit: () => enqueueAdmit(),
                publishEvent: (event) => eventStore.publish(event),
                hasLiveJob: async (runId) => {
                  const jobs = await jobQueue.getJobs(['waiting', 'active', 'delayed']);
                  return jobs.some(
                    (j) =>
                      j !== undefined &&
                      (j.data as { runId?: string } | undefined)?.runId === runId,
                  );
                },
              });
              return;
            }

            if (!episodePlaybookPort) {
              throw new Error('API_URL is required for episode production jobs');
            }
            const abortController = new AbortController();
            const unsubscribeCancel = await controlListener.subscribeCancel(
              payload.runId,
              (reason) => abortController.abort(reason),
            );
            try {
              await handleEpisodeProductionJob(
                {
                  pool: appPool,
                  checkpointer: managedCheckpointer.checkpointer,
                  tracer,
                  workerId: config.workerId,
                  signal: abortController.signal,
                  stepDelayMs: config.stepDelayMs,
                  mediaDir: config.mediaDir,
                  playbookPort: episodePlaybookPort,
                  outsidePollMs: config.episodeOutsidePollMs,
                  publishEvent: (event) => eventStore.publish(event),
                  enqueueJob: enqueueEpisodeJob,
                  enqueueAdmit: () => enqueueAdmit(),
                },
                payload as unknown as Record<string, unknown>,
              );
              span.setStatus({ code: SpanStatusCode.OK });
            } finally {
              await unsubscribeCancel();
            }
          } catch (error) {
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: error instanceof Error ? error.message : String(error),
            });
            throw error;
          } finally {
            span.end();
          }
        },
      ),
    );
  };

  const closeAbandonedEpisodeRun = async (job: Job | undefined, err: Error): Promise<void> => {
    if (!job || !isEpisodeJob(job)) return;
    const parsed = EpisodeJobDataSchema.parse(job.data);
    if (parsed.kind === EPISODE_ADMIT_JOB || parsed.kind === EPISODE_SWEEP_JOB) return;
    await failAbandonedEpisodeRun(
      {
        pool: appPool,
        enqueueAdmit: () => enqueueAdmit(),
        publishEvent: (event) => eventStore.publish(event),
      },
      { episodeId: parsed.episodeId, runId: parsed.runId },
      err.message,
    );
  };

  const handleAssistantJob = async (job: Job): Promise<void> => {
    if (!assistantToolPort) {
      throw new Error('API_URL is required for assistant turn jobs');
    }
    const payload = AssistantTurnJobDataSchema.parse(job.data);
    const abortController = new AbortController();
    const unsubscribeCancel = await controlListener.subscribeCancel(payload.runId, (reason) =>
      abortController.abort(reason),
    );
    try {
      await handleAssistantTurnJob(
        {
          store: assistantTurnStore,
          executeTool: (call, ctx) => assistantToolPort.forTurn(ctx)(call),
          spanSink: (span) => {
            void tracer.startActiveSpan(span.name, { attributes: span.attributes }, (s) => s.end());
          },
          abortSignal: abortController.signal,
        },
        {
          data: {
            runId: payload.runId,
            turnId: payload.turnId,
            threadId: payload.threadId,
            mode: payload.mode,
            message: payload.message,
            ...(payload.proposalId ? { proposalId: payload.proposalId } : {}),
            ...(payload.traceId ? { traceId: payload.traceId } : {}),
          },
        },
      );
    } finally {
      await unsubscribeCancel();
    }
  };

  const closeAbandonedAssistantTurn = async (
    job: Job | undefined,
    err: Error,
  ): Promise<void> => {
    if (!job || !isAssistantJob(job)) return;
    const parsed = AssistantTurnJobDataSchema.parse(job.data);
    await failAbandonedAssistantTurn(
      {
        store: assistantTurnStore,
        publishEvent: (event) => eventStore.publish(event as never),
      },
      { turnId: parsed.turnId, runId: parsed.runId },
      err.message,
    );
  };

  const processJob = async (job: Job): Promise<void> => {
    if (isAssistantJob(job)) {
      await handleAssistantJob(job);
      return;
    }
    if (isEpisodeJob(job)) {
      await handleEpisodeJob(job);
      return;
    }
    if (isPlaybookMoveJob(job)) {
      await runPlaybookMoveJob(playbookMoveDeps, job);
      return;
    }
    if (isSeriesPlanJob(job)) {
      await runSeriesPlanJob(seriesPlanDeps, job);
      return;
    }
    if (isResumeJob(job)) {
      await runResumeJob(deps, job);
      return;
    }
    await runStartJob(deps, job);
  };

  // A stalled job is failed, never redelivered (REQ-series-021 M4, M9).
  const workerOptions = seriesPlanWorkerOptions(config);

  const worker = new Worker(AGENT_JOBS_QUEUE, processJob, {
    connection: parseRedisConnection(config.redisUrl),
    prefix: config.queuePrefix,
    ...workerOptions,
  });

  // BullMQ delivery is at-least-once and a stalled job is failed by QueueEvents, not thrown by
  // the worker's processor, so both paths close an abandoned series-plan run (REQ-series-021 M4).
  const jobQueue = new Queue(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
    prefix: config.queuePrefix,
  });
  const queueEvents = new QueueEvents(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
    prefix: config.queuePrefix,
  });
  queueEvents.on('failed', ({ jobId, failedReason }) => {
    void (async () => {
      const job = await jobQueue.getJob(jobId).catch(() => undefined);
      const err = new Error(failedReason);
      await closeAbandonedAssistantTurn(job, err);
      await closeAbandonedEpisodeRun(job, err);
      await closeAbandonedPlaybookMoveRun(playbookMoveDeps, job, err);
      await closeAbandonedSeriesPlanRun(seriesPlanDeps, job, err);
    })();
  });

  worker.on('failed', (job, err) => {
    logger.error(
      {
        jobId: job?.id ?? 'unknown',
        jobName: job?.name ?? 'unknown',
        error: err.message,
      },
      'bullmq job failed',
    );
    void closeAbandonedAssistantTurn(job, err);
    void closeAbandonedEpisodeRun(job, err);
    void closeAbandonedPlaybookMoveRun(playbookMoveDeps, job, err);
    void closeAbandonedSeriesPlanRun(seriesPlanDeps, job, err);
  });

  worker.on('error', (err) => {
    logger.error({ error: err.message }, 'bullmq worker error');
  });

  await worker.waitUntilReady();
  logger.info(
    {
      workerId: config.workerId,
      queue: AGENT_JOBS_QUEUE,
      graphVersion: GRAPH_VERSION,
      stepDelayMs: config.stepDelayMs,
      lockDurationMs: config.lockDurationMs,
    },
    'worker ready',
  );

  let closed = false;
  return {
    worker,
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      logger.info({ workerId: config.workerId }, 'shutting down worker');
      // Graceful close: stops taking new jobs and waits for the active job to
      // finish and persist its checkpoint before the pools are released.
      await worker.close();
      await Promise.allSettled([
        controlListener.close(),
        queueEvents.close(),
        jobQueue.close(),
        eventStore.close(),
        appPool.end(),
        managedCheckpointer.close(),
      ]);
      logger.info({ workerId: config.workerId }, 'worker closed');
    },
  };
}

export { createObserver } from './graph-observer.js';
export { seriesPlanWorkerOptions } from '../series-plan/series-plan-job.js';
export type {
  RunJobControlListener,
  RunJobDeps,
  RunJobEventStore,
  RunJobLogger,
  WorkerRunGraph,
} from './run-job-types.js';
