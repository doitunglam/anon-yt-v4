import {
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  type AgentEvent,
  type SeriesPlanJobData,
} from '@aio/agent-events';
import {
  Command,
  FakeSeriesPlannerModel,
  INTERRUPT,
  SERIES_PLAN_GRAPH_VERSION,
  buildSeriesPlanGraph,
  isInterrupted,
  type SeriesPlanApprovalRequest,
  type SeriesPlanObserver,
  type SeriesPlanTaskName,
  type SeriesPlannerModelPort,
} from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import type { SeriesPlanStorePort } from './series-plan-store.js';

const tracer = trace.getTracer('@aio/worker-series-plan');

export type EmitSeriesPlanEventInput =
  | { type: 'running'; runId: string; traceId: string; workerId?: string }
  | { type: 'step'; runId: string; traceId: string; node: string; detail?: string }
  | {
      type: 'awaiting_approval';
      runId: string;
      traceId: string;
      prompt: string;
      interruptId?: string;
    }
  | { type: 'resumed'; runId: string; traceId: string; approved: boolean; note?: string }
  | { type: 'completed'; runId: string; traceId: string; output?: string }
  | {
      type: 'failed';
      runId: string;
      traceId: string;
      error: string;
      code?: string;
      failedTask?: string;
    }
  | { type: 'cancelled'; runId: string; traceId: string; reason?: string };

export interface SeriesPlanEventEmitter {
  emit(event: EmitSeriesPlanEventInput): Promise<AgentEvent>;
  findLatestTraceId?(runId: string): Promise<string | null>;
}

export interface SeriesPlanHandlerDeps {
  checkpointer: BaseCheckpointSaver;
  eventEmitter: SeriesPlanEventEmitter;
  seriesStore: SeriesPlanStorePort;
  modelPort?: SeriesPlannerModelPort;
  workerId: string;
  signal?: AbortSignal;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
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

export async function executeSeriesPlanJob(
  jobData: SeriesPlanJobData,
  deps: SeriesPlanHandlerDeps,
): Promise<void> {
  const { runId, seriesId } = jobData;
  const traceId =
    jobData.traceId ?? (await deps.eventEmitter.findLatestTraceId?.(runId)) ?? randomUUID();

  let currentTask: SeriesPlanTaskName | null = null;

  const observer: SeriesPlanObserver = {
    onTaskStart: async ({ taskName, round }) => {
      currentTask = taskName;
      await tracer.startActiveSpan(
        `series_plan.task.${taskName}`,
        {
          attributes: {
            'aio.run_id': runId,
            'aio.series_id': seriesId,
            'aio.task_name': taskName,
            'aio.round': round,
            'aio.graph_version': SERIES_PLAN_GRAPH_VERSION,
          },
        },
        async (span) => {
          try {
            await deps.eventEmitter.emit({
              type: 'step',
              runId,
              traceId,
              node: taskName,
              detail: `Round ${round}`,
            });
            span.setStatus({ code: SpanStatusCode.OK });
          } finally {
            span.end();
          }
        },
      );
    },
  };

  const graph = buildSeriesPlanGraph(deps.checkpointer, {
    modelPort: deps.modelPort ?? new FakeSeriesPlannerModel({ failRound1: true }),
    persistencePort: deps.seriesStore,
    observer,
  });

  const invokeConfig = {
    configurable: { thread_id: runId },
    signal: deps.signal,
  };

  try {
    let result;
    if (jobData.kind === SERIES_PLAN_START_JOB) {
      await deps.eventEmitter.emit({
        type: 'running',
        runId,
        traceId,
        workerId: deps.workerId,
      });

      result = await graph.invoke(
        {
          seriesId: jobData.seriesId,
          channelId: jobData.channelId,
          title: jobData.title,
          topic: jobData.topic,
          episodeCount: jobData.episodeCount,
          channelBrief: jobData.channelBrief,
          customFields: jobData.customFields,
          planBrief: jobData.planBrief,
          checklist: jobData.checklist,
          approver: jobData.approver,
          mode: jobData.mode,
          ownerNotes: jobData.ownerNotes,
          previousPlan: jobData.previousPlan ?? null,
          lockedEpisodes: jobData.lockedEpisodes,
          maxRounds: jobData.maxRounds,
        },
        invokeConfig,
      );
    } else if (jobData.kind === SERIES_PLAN_RESUME_JOB) {
      await deps.eventEmitter.emit({
        type: 'resumed',
        runId,
        traceId,
        approved: jobData.approved,
        note: jobData.note,
      });

      result = await graph.invoke(
        new Command({
          resume: {
            approved: jobData.approved,
            note: jobData.note,
          },
        }),
        invokeConfig,
      );
    } else if (jobData.kind === SERIES_PLAN_RETRY_JOB) {
      await deps.seriesStore.clearFailure(seriesId);
      await deps.eventEmitter.emit({
        type: 'running',
        runId,
        traceId,
        workerId: deps.workerId,
      });

      result = await graph.invoke(null, invokeConfig);
    } else {
      throw new Error(`Unsupported series plan job kind`);
    }

    if (isInterrupted(result)) {
      const interrupts = result[INTERRUPT] as Array<{ value?: SeriesPlanApprovalRequest }>;
      const req = interrupts[0]?.value;
      await deps.eventEmitter.emit({
        type: 'awaiting_approval',
        runId,
        traceId,
        prompt: req?.prompt ?? 'Approve series plan to materialize episodes',
        interruptId: req?.interruptId,
      });
      return;
    }

    if (result.outcome === 'unapproved') {
      const failedTask: SeriesPlanTaskName = 'series.plan.review';
      const failedError = `Checklist did not pass after ${result.reviewRounds.length} rounds`;
      await deps.seriesStore.markFailed({
        seriesId,
        failedTask,
        failedError,
        reviewRun: result.reviewRun,
      });
      await deps.eventEmitter.emit({
        type: 'failed',
        runId,
        traceId,
        error: failedError,
        failedTask,
      });
      return;
    }

    if (result.outcome === 'rejected') {
      await deps.seriesStore.markCancelled?.(seriesId);
      await deps.eventEmitter.emit({
        type: 'cancelled',
        runId,
        traceId,
        reason: 'Rejected at approval gate',
      });
      return;
    }

    const episodeCount = result.draft?.episodes.length ?? 0;
    await deps.eventEmitter.emit({
      type: 'completed',
      runId,
      traceId,
      output: `Series plan approved with ${episodeCount} planned episodes`,
    });
  } catch (error) {
    if (isAbortError(error, deps.signal)) {
      await deps.seriesStore.markCancelled?.(seriesId);
      await deps.eventEmitter.emit({
        type: 'cancelled',
        runId,
        traceId,
        reason: 'Cancelled via control channel',
      });
      return;
    }

    const failedTask =
      currentTask ??
      (jobData.kind === SERIES_PLAN_RETRY_JOB ? jobData.failedTask : 'series.plan.draft');
    const failedError = error instanceof Error ? error.message : String(error);

    await deps.seriesStore.markFailed({
      seriesId,
      failedTask,
      failedError,
    });
    await deps.eventEmitter.emit({
      type: 'failed',
      runId,
      traceId,
      error: failedError,
      failedTask,
    });
    throw error;
  }
}
