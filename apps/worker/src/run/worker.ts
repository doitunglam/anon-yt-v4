import { AGENT_JOBS_QUEUE, parseRedisConnection } from '@aio/agent-events';
import {
  GRAPH_VERSION,
  buildGraph,
  createPostgresCheckpointer,
  type DomainAgentObserver,
  type ManagedPostgresCheckpointer,
} from '@aio/domain-agent';
import { Worker, type Job } from 'bullmq';
import pg from 'pg';
import type { Logger } from 'pino';
import type { WorkerConfig } from '../bootstrap/config.js';
import { waitForPostgres } from '../bootstrap/db-ready.js';
import { getLogger } from '../bootstrap/telemetry.js';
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
  const controlListener = new RunControlListener(config.redisUrl);
  const logger = getLogger();

  const deps = createRunJobDeps({
    config,
    eventStore,
    controlListener,
    checkpointer: managedCheckpointer,
    logger,
  });

  const processJob = async (job: Job): Promise<void> => {
    if (isResumeJob(job)) {
      await runResumeJob(deps, job);
      return;
    }
    await runStartJob(deps, job);
  };

  const lockRenewTime = Math.max(5_000, Math.floor(config.lockDurationMs / 5));

  const worker = new Worker(AGENT_JOBS_QUEUE, processJob, {
    connection: parseRedisConnection(config.redisUrl),
    concurrency: config.concurrency,
    lockDuration: config.lockDurationMs,
    lockRenewTime,
    stalledInterval: 60_000,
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
        eventStore.close(),
        appPool.end(),
        managedCheckpointer.close(),
      ]);
      logger.info({ workerId: config.workerId }, 'worker closed');
    },
  };
}

export { createObserver } from './graph-observer.js';
export type {
  RunJobControlListener,
  RunJobDeps,
  RunJobEventStore,
  RunJobLogger,
  WorkerRunGraph,
} from './run-job-types.js';
