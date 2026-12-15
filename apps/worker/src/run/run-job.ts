import {
  AGENT_JOBS_QUEUE,
  ResumeJobDataSchema,
  StartJobDataSchema,
  type ResumeJobData,
  type StartJobData,
} from '@aio/agent-events';
import {
  Command,
  GRAPH_VERSION,
  INTERRUPT,
  isInterrupted,
  type ApprovalRequest,
} from '@aio/domain-agent';
import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  context,
  propagation,
  trace,
} from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import { createObserver } from './graph-observer.js';
import type { RunJobDeps } from './run-job-types.js';

const tracer = trace.getTracer('@aio/worker');

/** Fields every job payload shares: what tracing and trace-id resolution read. */
type JobPayloadBase = {
  runId: string;
  traceId?: string;
  traceparent?: string;
  tracestate?: string;
};

/**
 * The start/resume differences, passed into the one shared execution wrapper so
 * the two formerly duplicated handlers collapse into a single code path while
 * each job kind still names its own span attributes, first event and graph input.
 */
export interface JobExecution<P extends JobPayloadBase> {
  schema: { parse(input: unknown): P };
  spanName: string;
  graphSpanName: string;
  spanAttributes(payload: P): Record<string, string | number | boolean>;
  graphSpanAttributes(payload: P): Record<string, string | number | boolean>;
  /** Runs before the trace id is resolved (a start job upserts its run row here). */
  prepare(payload: P): Promise<void>;
  /** Logs and emits the first event (`running` or `resumed`); cancellation is armed by then. */
  begin(payload: P, traceId: string): Promise<void>;
  /** The first argument to `graph.invoke`. */
  input(payload: P): unknown;
  /** Present for resume jobs, whose approval gate can reject; returns the rejection note. */
  rejectReason?(payload: P): string | undefined;
}

export function extractParentContext(carrier: { traceparent?: string; tracestate?: string }) {
  if (!carrier.traceparent) {
    return ROOT_CONTEXT;
  }
  const headers: Record<string, string> = { traceparent: carrier.traceparent };
  if (carrier.tracestate) {
    headers.tracestate = carrier.tracestate;
  }
  return propagation.extract(ROOT_CONTEXT, headers);
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }
  return false;
}

/**
 * Runs one BullMQ job through the agent graph — start and resume alike. It is the
 * single execution wrapper the worker uses for both job kinds; only the
 * `JobExecution` spec differs, so start and resume can never drift apart again.
 */
export async function executeJob<P extends JobPayloadBase>(
  deps: RunJobDeps,
  execution: JobExecution<P>,
  job: Job,
): Promise<void> {
  // Zod validation runs before anything is emitted: an invalid payload fails the
  // job without writing a half-formed run to the store.
  const payload = execution.schema.parse(job.data);
  const { runId } = payload;
  const parentCtx = extractParentContext(payload);

  await context.with(parentCtx, () =>
    tracer.startActiveSpan(
      execution.spanName,
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': runId,
          'aio.worker_id': deps.workerId,
          ...execution.spanAttributes(payload),
        },
      },
      async (span) => {
        // P2-R9: generic start/resume jobs must never touch a non-generic run (such as a Series plan run).
        const runKind = await deps.eventStore.findRunKind?.(runId);
        if (runKind && runKind !== 'job') {
          (deps.logger.warn ?? deps.logger.info)(
            { runId, runKind, jobName: job.name },
            'ignoring generic worker job for non-generic run',
          );
          span.end();
          return;
        }

        await execution.prepare(payload);
        const activeTraceId = span.spanContext().traceId;
        const traceId =
          payload.traceId ??
          (activeTraceId && !/^0+$/.test(activeTraceId) ? activeTraceId : undefined) ??
          (await deps.eventStore.findLatestTraceId(runId)) ??
          randomUUID();

        const abortController = new AbortController();
        let cancelReason = 'Cancelled via control channel';
        const unsubscribeCancel = await deps.controlListener.subscribeCancel(runId, (reason) => {
          cancelReason = reason;
          abortController.abort(reason);
        });

        try {
          await execution.begin(payload, traceId);

          const graph = deps.graphFactory(
            createObserver(deps.eventStore, deps.logger, runId, traceId),
            deps.stepDelayMs,
          );

          const result = await tracer.startActiveSpan(
            execution.graphSpanName,
            {
              attributes: {
                'aio.run_id': runId,
                ...execution.graphSpanAttributes(payload),
              },
            },
            async (graphSpan) => {
              try {
                const res = await graph.invoke(execution.input(payload), {
                  configurable: { thread_id: runId },
                  signal: abortController.signal,
                });
                graphSpan.setStatus({ code: SpanStatusCode.OK });
                return res;
              } catch (err) {
                graphSpan.setStatus({
                  code: SpanStatusCode.ERROR,
                  message: err instanceof Error ? err.message : String(err),
                });
                throw err;
              } finally {
                graphSpan.end();
              }
            },
          );

          if (isInterrupted(result)) {
            const interrupts = result[INTERRUPT] as Array<{
              value?: ApprovalRequest;
            }>;
            const req = interrupts[0]?.value;
            await deps.eventStore.emit({
              type: 'awaiting_approval',
              runId,
              traceId,
              prompt: req?.prompt ?? 'Approval required to continue',
              interruptId: req?.interruptId,
            });
            deps.logger.info(
              { runId, status: 'awaiting_approval', graphVersion: GRAPH_VERSION },
              'agent run awaiting approval',
            );
            span.setStatus({ code: SpanStatusCode.OK });
            return;
          }

          if (execution.rejectReason && result.outcome === 'rejected') {
            await deps.eventStore.emit({
              type: 'cancelled',
              runId,
              traceId,
              reason: execution.rejectReason(payload) ?? 'Rejected at approval gate',
            });
            deps.logger.info({ runId, status: 'cancelled' }, 'agent run rejected at approval gate');
            span.setStatus({ code: SpanStatusCode.OK });
            return;
          }

          await deps.eventStore.emit({
            type: 'completed',
            runId,
            traceId,
            output: result.finalOutput,
          });
          deps.logger.info({ runId, status: 'completed' }, 'agent run completed');
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          if (isAbortError(error, abortController.signal)) {
            await deps.eventStore.emit({
              type: 'cancelled',
              runId,
              traceId,
              reason: cancelReason,
            });
            deps.logger.info({ runId, status: 'cancelled' }, 'agent run cancelled');
            span.setStatus({ code: SpanStatusCode.OK });
            return;
          }

          const message = error instanceof Error ? error.message : String(error);
          await deps.eventStore.emit({
            type: 'failed',
            runId,
            traceId,
            error: message,
          });
          deps.logger.error({ runId, status: 'failed', error: message }, 'agent run failed');
          span.setStatus({ code: SpanStatusCode.ERROR, message });
          throw error;
        } finally {
          await unsubscribeCancel();
          span.end();
        }
      },
    ),
  );
}

/** The start job: upserts the run row, then invokes the graph with the prompt. */
export async function runStartJob(deps: RunJobDeps, job: Job): Promise<void> {
  const execution: JobExecution<StartJobData> = {
    schema: StartJobDataSchema,
    spanName: 'worker.job.start',
    graphSpanName: 'worker.graph.invoke',
    spanAttributes: (payload) => ({
      'aio.graph_version': GRAPH_VERSION,
      'aio.prompt_length': payload.prompt.length,
    }),
    graphSpanAttributes: () => ({ 'aio.graph_version': GRAPH_VERSION }),
    prepare: async (payload) => {
      await deps.eventStore.ensureRunRow(payload.runId, payload.prompt);
    },
    begin: async (payload, traceId) => {
      deps.logger.info({ runId: payload.runId, workerId: deps.workerId }, 'starting agent run');
      await deps.eventStore.emit({
        type: 'running',
        runId: payload.runId,
        traceId,
        workerId: deps.workerId,
      });
    },
    input: (payload) => ({ prompt: payload.prompt }),
  };

  await executeJob(deps, execution, job);
}

/** The resume job: resumes the checkpointed graph with the owner's decision. */
export async function runResumeJob(deps: RunJobDeps, job: Job): Promise<void> {
  const execution: JobExecution<ResumeJobData> = {
    schema: ResumeJobDataSchema,
    spanName: 'worker.job.resume',
    graphSpanName: 'worker.graph.resume',
    spanAttributes: (payload) => ({ 'aio.approved': payload.approved }),
    graphSpanAttributes: (payload) => ({ 'aio.approved': payload.approved }),
    prepare: async () => {},
    begin: async (payload, traceId) => {
      deps.logger.info({ runId: payload.runId, approved: payload.approved }, 'resuming agent run');
      await deps.eventStore.emit({
        type: 'resumed',
        runId: payload.runId,
        traceId,
        approved: payload.approved,
        note: payload.note,
      });
    },
    input: (payload) => new Command({ resume: { approved: payload.approved, note: payload.note } }),
    rejectReason: (payload) => payload.note,
  };

  await executeJob(deps, execution, job);
}

/** True when a BullMQ job is a resume job, by its queue name or its `kind` field. */
export function isResumeJob(job: Job): boolean {
  const rawKind =
    typeof job.data === 'object' && job.data !== null && 'kind' in job.data
      ? (job.data as { kind?: unknown }).kind
      : undefined;
  return job.name === 'resume' || rawKind === 'resume';
}
