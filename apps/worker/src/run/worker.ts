import { AGENT_JOBS_QUEUE, parseRedisConnection } from '@aio/agent-events';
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
  const controlListener = new RunControlListener(config.redisUrl);
  const logger = getLogger();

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

  const processJob = async (job: Job): Promise<void> => {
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
    ...workerOptions,
  });

  // BullMQ delivery is at-least-once and a stalled job is failed by QueueEvents, not thrown by
  // the worker's processor, so both paths close an abandoned series-plan run (REQ-series-021 M4).
  const jobQueue = new Queue(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
  });
  const queueEvents = new QueueEvents(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
  });
  queueEvents.on('failed', ({ jobId, failedReason }) => {
    void (async () => {
      const job = await jobQueue.getJob(jobId).catch(() => undefined);
      const err = new Error(failedReason);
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
