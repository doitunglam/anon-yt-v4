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
  SeriesPlanSupersededError,
  buildSeriesPlanGraph,
  isInterrupted,
  type SeriesPlanApprovalRequest,
  type SeriesPlanObserver,
  type SeriesPlanPersistencePort,
  type SeriesPlanTaskName,
  type SeriesPlannerModelPort,
} from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import { RunSupersededError, type RunStatus } from './event-store.js';
import type { PlanWriteResult, SeriesPlanStorePort } from './series-plan-store.js';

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
  emit(
    event: EmitSeriesPlanEventInput,
    options?: { expectedStatus?: RunStatus },
  ): Promise<AgentEvent>;
  findLatestTraceId?(runId: string): Promise<string | null>;
  /** Publishes an event a store transaction already appended (REQ-series-020). */
  publish?(event: AgentEvent): Promise<void>;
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

/** `true` unless the store reported the write as superseded (REQ-series-016 M3). */
function wrote(result: PlanWriteResult): boolean {
  if (result === false) return false;
  if (result && typeof result === 'object') return result.wrote;
  return true;
}

function storedEvent(result: PlanWriteResult): AgentEvent | null {
  return result && typeof result === 'object' ? result.event : null;
}

export async function executeSeriesPlanJob(
  jobData: SeriesPlanJobData,
  deps: SeriesPlanHandlerDeps,
): Promise<void> {
  const { runId, seriesId } = jobData;
  const traceId =
    jobData.traceId ?? (await deps.eventEmitter.findLatestTraceId?.(runId)) ?? randomUUID();

  let currentTask: SeriesPlanTaskName | null = null;
  let terminalEvent: AgentEvent | null = null;

  const publishStored = async (event: AgentEvent | null): Promise<void> => {
    if (event) await deps.eventEmitter.publish?.(event);
  };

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

  // Every write the graph makes carries this job's run id, so the store can make it a
  // compare-and-set on the active run (REQ-series-016 M1). Writes that end or pause a run also
  // append the run event in the same transaction (REQ-series-020).
  const persistencePort: SeriesPlanPersistencePort = {
    saveDraft: async (id, plan) => {
      const result = await deps.seriesStore.saveDraft(id, plan, runId, traceId);
      return wrote(result);
    },
    markProposed: async (input) => {
      const result = await deps.seriesStore.markProposed({ ...input, runId, traceId });
      terminalEvent = storedEvent(result) ?? terminalEvent;
      return wrote(result);
    },
    approveAndMaterializeEpisodes: async (input) => {
      const result = await deps.seriesStore.approveAndMaterializeEpisodes({
        ...input,
        runId,
        traceId,
      });
      terminalEvent = storedEvent(result) ?? terminalEvent;
      return wrote(result);
    },
  };

  const graph = buildSeriesPlanGraph(deps.checkpointer, {
    modelPort: deps.modelPort ?? new FakeSeriesPlannerModel({ failRound1: true }),
    persistencePort,
    observer,
  });

  // Retry resumes the plan thread (checkpoints) on a new run id (REQ-series-011 M2).
  const threadId = jobData.kind === SERIES_PLAN_START_JOB ? runId : (jobData.threadId ?? runId);
  const invokeConfig = {
    configurable: { thread_id: threadId },
    signal: deps.signal,
  };

  let claimed = false;

  /** The claim (REQ-series-021 M1): the first event append compares the run status. */
  const claim = async (
    input: EmitSeriesPlanEventInput,
    expectedStatus: RunStatus,
  ): Promise<boolean> => {
    // The append itself is a compare-and-set on the run status (REQ-series-021 M1); the read is
    // the same check for an emitter that cannot express it.
    if ((await deps.seriesStore.isRunStatus?.(input.runId, expectedStatus)) === false) {
      return false;
    }
    try {
      await deps.eventEmitter.emit(input, { expectedStatus });
      return true;
    } catch (error) {
      if (error instanceof RunSupersededError) return false;
      throw error;
    }
  };

  try {
    let result;
    if (jobData.kind === SERIES_PLAN_START_JOB) {
      claimed = await claim(
        { type: 'running', runId, traceId, workerId: deps.workerId },
        'queued',
      );
      if (!claimed) return;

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
      claimed = await claim(
        {
          type: 'resumed',
          runId,
          traceId,
          approved: jobData.approved,
          note: jobData.note,
        },
        'awaiting_approval',
      );
      if (!claimed) return;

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
      claimed = await claim(
        { type: 'running', runId, traceId, workerId: deps.workerId },
        'queued',
      );
      if (!claimed) return;

      // An empty plan thread (no checkpoint) is run from the stored start input instead of
      // invoking it without input (REQ-series-011 M6, N5).
      // REQ-series-011 M7, N7: A checkpointer read error is a job failure, never "no checkpoint".
      // No error on any read may be turned into a default that changes which path the job takes.
      const checkpoint = await deps.checkpointer.getTuple({
        configurable: { thread_id: threadId },
      });
      if (checkpoint) {
        // REQ-series-021 M7: a retry of series.plan.materialize resumes with the owner's
        // stored Approve decision via Command({ resume: { approved: true } }) when the thread
        // is still at the approval_gate interrupt, so it never pauses again.
        const resumeValue =
          jobData.failedTask === 'series.plan.materialize'
            ? new Command({ resume: { approved: true } })
            : null;
        result = await graph.invoke(resumeValue, invokeConfig);
      } else if (jobData.startInput) {
        result = await graph.invoke({ ...jobData.startInput }, invokeConfig);
      } else {
        result = await graph.invoke(null, invokeConfig);
      }
    } else {
      throw new Error(`Unsupported series plan job kind`);
    }

    if (isInterrupted(result)) {
      if (terminalEvent) {
        await publishStored(terminalEvent);
        return;
      }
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
      const stored = await deps.seriesStore.markFailed({
        seriesId,
        failedTask,
        failedError,
        reviewRun: result.reviewRun,
        runId,
        traceId,
      });
      if (!wrote(stored)) return;
      const event = storedEvent(stored);
      if (event) {
        await publishStored(event);
      } else {
        await deps.eventEmitter.emit({
          type: 'failed',
          runId,
          traceId,
          error: failedError,
          failedTask,
        });
      }
      return;
    }

    if (result.outcome === 'rejected') {
      const stored = await deps.seriesStore.markCancelled?.({
        seriesId,
        runId,
        traceId,
        reason: 'Rejected at approval gate',
      });
      if (!wrote(stored)) return;
      const event = storedEvent(stored);
      if (event) {
        await publishStored(event);
      } else {
        await deps.eventEmitter.emit({
          type: 'cancelled',
          runId,
          traceId,
          reason: 'Rejected at approval gate',
        });
      }
      return;
    }

    const episodeCount = result.draft?.episodes.length ?? 0;
    if (terminalEvent) {
      await publishStored(terminalEvent);
      return;
    }
    await deps.eventEmitter.emit({
      type: 'completed',
      runId,
      traceId,
      output: `Series plan approved with ${episodeCount} planned episodes`,
    });
  } catch (error) {
    // The owner's action won: the run was superseded. Stop quietly, write nothing, do not retry
    // (REQ-series-016 M3, M6).
    if (error instanceof SeriesPlanSupersededError || error instanceof RunSupersededError) {
      return;
    }

    if (isAbortError(error, deps.signal)) {
      // The cancel control aborted the job. If the owner already closed the run this writes
      // nothing; a superseded abort path never rejects (REQ-series-016 M6, N5).
      const stored = await deps.seriesStore.markCancelled?.({
        seriesId,
        runId,
        traceId,
        reason: 'Cancelled via control channel',
      });
      if (!wrote(stored)) return;
      const event = storedEvent(stored);
      if (event) {
        await publishStored(event);
      } else {
        await deps.eventEmitter.emit({
          type: 'cancelled',
          runId,
          traceId,
          reason: 'Cancelled via control channel',
        });
      }
      return;
    }

    // REQ-series-021 M11: if the claim failed (never appended the first event), do not write
    // a separate failure; re-throw so BullMQ fails the job and failAbandonedRun closes the run
    // and series atomically.
    if (!claimed) {
      throw error;
    }

    // REQ-series-021 M12, N8: an approved run (resume job after a committed Approve) fails on
    // series.plan.materialize, derived from the run's committed state, not from a handler fallback.
    // The resume job's first task is materialize; a retry job uses its failedTask; a start job uses draft.
    let failedTask: SeriesPlanTaskName;
    if (currentTask) {
      failedTask = currentTask;
    } else if (jobData.kind === SERIES_PLAN_RETRY_JOB) {
      failedTask = jobData.failedTask as SeriesPlanTaskName;
    } else if (jobData.kind === SERIES_PLAN_RESUME_JOB) {
      failedTask = 'series.plan.materialize';
    } else {
      failedTask = 'series.plan.draft';
    }
    const failedError = error instanceof Error ? error.message : String(error);

    const stored = await deps.seriesStore.markFailed({
      seriesId,
      failedTask,
      failedError,
      runId,
      traceId,
    });
    if (!wrote(stored)) return;
    const event = storedEvent(stored);
    if (event) {
      // The failure is recorded atomically with the run's terminal event: the job completes, so
      // BullMQ does not deliver it again (REQ-series-016 M3, REQ-series-020 M1).
      await publishStored(event);
      return;
    }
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
