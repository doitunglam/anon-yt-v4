import {
  AGENT_JOBS_QUEUE,
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  PlaybookMoveJobDataSchema,
} from '@aio/agent-events';
import { PLAYBOOK_MOVE_GRAPH_VERSION } from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { SpanKind, SpanStatusCode, context, trace } from '@opentelemetry/api';
import type { Job } from 'bullmq';
import type { RunEventStore } from './run/event-store.js';
import { extractParentContext } from './run/run-job.js';
import type { RunJobControlListener, RunJobLogger } from './run/run-job-types.js';
import { executePlaybookMoveJob } from './playbook-move-handler.js';
import type { PlaybookMoveStore } from './playbook-move-store.js';

const tracer = trace.getTracer('@aio/worker');

const PLAYBOOK_MOVE_JOB_KINDS: ReadonlySet<unknown> = new Set([
  PLAYBOOK_MOVE_START_JOB,
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
]);

/** Everything one `playbook-move` job needs from the process (built in `run/worker.ts`). */
export interface PlaybookMoveJobDeps {
  checkpointer: BaseCheckpointSaver;
  eventStore: RunEventStore;
  playbookMoveStore: PlaybookMoveStore;
  controlListener: RunJobControlListener;
  workerId: string;
  stepDelayMs: number;
  logger: RunJobLogger;
}

function jobKindOf(job: Job | undefined): unknown {
  const data = job?.data as { kind?: unknown } | null | undefined;
  return typeof data === 'object' && data !== null ? data.kind : undefined;
}

/** A job of the shared agent queue that belongs to the playbook-move graph. */
export function isPlaybookMoveJob(job: Job): boolean {
  return PLAYBOOK_MOVE_JOB_KINDS.has(jobKindOf(job)) || PLAYBOOK_MOVE_JOB_KINDS.has(job.name);
}

/** Runs one `playbook-move` job under a consumer span, with cancellation armed for its run. */
export async function runPlaybookMoveJob(deps: PlaybookMoveJobDeps, job: Job): Promise<void> {
  const payload = PlaybookMoveJobDataSchema.parse(job.data);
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
          'aio.move_id': payload.moveId,
          'aio.move_version_id': payload.versionId,
          'aio.worker_id': deps.workerId,
          'aio.graph_version': PLAYBOOK_MOVE_GRAPH_VERSION,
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
          if (payload.kind === PLAYBOOK_MOVE_START_JOB) {
            await deps.eventStore.ensureRunRow(
              payload.runId,
              `playbook-move:${payload.key}:v${payload.versionNumber}`,
              { kind: 'playbook-move', moveId: payload.moveId },
            );
          }

          await executePlaybookMoveJob(payload, {
            checkpointer: deps.checkpointer,
            eventEmitter: deps.eventStore,
            moveStore: deps.playbookMoveStore,
            tracer,
            workerId: deps.workerId,
            signal: abortController.signal,
            stepDelayMs: deps.stepDelayMs,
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
 * Closes the run of a `playbook-move` job BullMQ ended `failed` (thrown or stalled)
 * (REQ-playbook-020 M2). Jobs of other graphs are ignored.
 */
export async function closeAbandonedPlaybookMoveRun(
  deps: Pick<PlaybookMoveJobDeps, 'eventStore' | 'playbookMoveStore' | 'logger'>,
  job: Job | undefined,
  error: Error,
): Promise<void> {
  if (!job || !PLAYBOOK_MOVE_JOB_KINDS.has(jobKindOf(job))) return;
  try {
    const parsed = PlaybookMoveJobDataSchema.parse(job.data);
    const event = await deps.playbookMoveStore.failAbandonedRun({
      versionId: parsed.versionId,
      runId: parsed.runId,
      reason: error.message,
    });
    if (event) await deps.eventStore.publish(event);
  } catch (failure) {
    deps.logger.error(
      { error: failure instanceof Error ? failure.message : String(failure) },
      'could not close the run of a failed playbook-move job',
    );
  }
}
