import {
  AGENT_JOBS_QUEUE,
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  SeriesPlanJobDataSchema,
} from '@aio/agent-events';
import { SERIES_PLAN_GRAPH_VERSION } from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { SpanKind, SpanStatusCode, context, trace } from '@opentelemetry/api';
import type { Job } from 'bullmq';
import type { WorkerConfig } from '../bootstrap/config.js';
import type { RunEventStore } from '../run/event-store.js';
import { extractParentContext } from '../run/run-job.js';
import type { RunJobControlListener, RunJobLogger } from '../run/run-job-types.js';
import { executeSeriesPlanJob } from './series-plan-handler.js';
import type { SeriesPlanStore } from './series-plan-store.js';

const tracer = trace.getTracer('@aio/worker');

const SERIES_PLAN_JOB_KINDS: ReadonlySet<unknown> = new Set([
  SERIES_PLAN_START_JOB,
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
]);

/** Everything one `series-plan` job needs from the process (built in `run/worker.ts`). */
export interface SeriesPlanJobDeps {
  checkpointer: BaseCheckpointSaver;
  eventStore: RunEventStore;
  seriesPlanStore: SeriesPlanStore;
  controlListener: RunJobControlListener;
  workerId: string;
  logger: RunJobLogger;
}

function jobKindOf(job: Job | undefined): unknown {
  const data = job?.data as { kind?: unknown } | null | undefined;
  return typeof data === 'object' && data !== null ? data.kind : undefined;
}

/** A job of the shared agent queue that belongs to the series-plan graph. */
export function isSeriesPlanJob(job: Job): boolean {
  return SERIES_PLAN_JOB_KINDS.has(jobKindOf(job)) || SERIES_PLAN_JOB_KINDS.has(job.name);
}

/**
 * Worker options for the `series-plan` jobs: a stalled job is failed by BullMQ, never redelivered
 * (REQ-series-021 M4). The `failed` listener then closes the run via `failAbandonedRun`.
 * Returns lockRenewTime and stalledInterval so the worker can use them (REQ-series-021 M9).
 */
export function seriesPlanWorkerOptions(
  config: Pick<WorkerConfig, 'concurrency' | 'lockDurationMs'>,
): {
  concurrency: number;
  lockDuration: number;
  lockRenewTime: number;
  stalledInterval: number;
  maxStalledCount: number;
} {
  const lockRenewTime = Math.max(5000, Math.floor(config.lockDurationMs / 5));
  const stalledInterval = 60_000;
  // lockRenewTime must stay at most half the lock, or a live job could be failed as stalled.
  if (2 * lockRenewTime > config.lockDurationMs) {
    throw new Error('lockRenewTime must be <= half of lockDuration');
  }
  return {
    concurrency: config.concurrency,
    lockDuration: config.lockDurationMs,
    lockRenewTime,
    stalledInterval,
    maxStalledCount: 0,
  };
}

/** Runs one `series-plan` job under a consumer span, with cancellation armed for its run. */
export async function runSeriesPlanJob(deps: SeriesPlanJobDeps, job: Job): Promise<void> {
  const payload = SeriesPlanJobDataSchema.parse(job.data);
  const parentCtx = extractParentContext(payload);

  await context.with(parentCtx, () =>
    tracer.startActiveSpan(
      `worker.job.${payload.kind}`,
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.series_id': payload.seriesId,
          'aio.worker_id': deps.workerId,
          'aio.graph_version': SERIES_PLAN_GRAPH_VERSION,
          'aio.job_kind': payload.kind,
        },
      },
      async (span) => {
        const abortController = new AbortController();
        const unsubscribeCancel = await deps.controlListener.subscribeCancel(
          payload.runId,
          (reason) => {
            abortController.abort(reason);
          },
        );

        try {
          if (payload.kind === SERIES_PLAN_START_JOB) {
            await deps.eventStore.ensureRunRow(payload.runId, `series-plan:${payload.seriesId}`);
          }

          await executeSeriesPlanJob(payload, {
            checkpointer: deps.checkpointer,
            eventEmitter: deps.eventStore,
            seriesStore: deps.seriesPlanStore,
            workerId: deps.workerId,
            signal: abortController.signal,
          });
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          await unsubscribeCancel();
          span.end();
        }
      },
    ),
  );
}

/**
 * Closes the run of a `series-plan` job BullMQ ended `failed` (thrown or stalled)
 * (REQ-series-021 M4, M5). Jobs of other graphs are ignored.
 */
export async function closeAbandonedSeriesPlanRun(
  deps: Pick<SeriesPlanJobDeps, 'eventStore' | 'seriesPlanStore' | 'logger'>,
  job: Job | undefined,
  error: Error,
): Promise<void> {
  if (!job || !SERIES_PLAN_JOB_KINDS.has(jobKindOf(job))) return;
  try {
    const parsed = SeriesPlanJobDataSchema.parse(job.data);
    const event = await deps.seriesPlanStore.failAbandonedRun({
      seriesId: parsed.seriesId,
      runId: parsed.runId,
      jobKind: parsed.kind,
      failedTask: parsed.kind === SERIES_PLAN_RETRY_JOB ? parsed.failedTask : undefined,
      error: error.message,
    });
    if (event) await deps.eventStore.publish(event);
  } catch (failure) {
    deps.logger.error(
      { error: failure instanceof Error ? failure.message : String(failure) },
      'could not close the run of a failed series-plan job',
    );
  }
}
