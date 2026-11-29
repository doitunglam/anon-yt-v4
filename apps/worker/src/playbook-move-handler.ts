import {
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  type AgentEvent,
  type PlaybookMoveJobData,
} from '@aio/agent-events';
import {
  Command,
  FakeMoveBuilderModel,
  INTERRUPT,
  PLAYBOOK_MOVE_GRAPH_VERSION,
  buildPlaybookMoveGraph,
  isInterrupted,
  type MoveBuilderModelPort,
  type PlaybookMoveApprovalRequest,
  type PlaybookMoveObserver,
  type PlaybookMoveTaskName,
} from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { SpanStatusCode, trace, type Tracer } from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import type { PlaybookMoveStorePort } from './playbook-move-store.js';

const defaultTracer = trace.getTracer('@aio/worker-playbook-move');

export type EmitPlaybookMoveEventInput =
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

export interface PlaybookMoveEventEmitter {
  emit(event: EmitPlaybookMoveEventInput): Promise<AgentEvent>;
  findLatestTraceId?(runId: string): Promise<string | null>;
}

export interface PlaybookMoveHandlerDeps {
  checkpointer: BaseCheckpointSaver;
  eventEmitter: PlaybookMoveEventEmitter;
  moveStore: PlaybookMoveStorePort;
  modelPort?: MoveBuilderModelPort;
  tracer?: Tracer;
  workerId: string;
  signal?: AbortSignal;
  /** Pause after each emitted task step so live progress is observable (dev only; default 0). */
  stepDelayMs?: number;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'),
      );
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'),
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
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

export async function executePlaybookMoveJob(
  jobData: PlaybookMoveJobData,
  deps: PlaybookMoveHandlerDeps,
): Promise<void> {
  const { runId, moveId, versionId } = jobData;
  const activeTracer = deps.tracer ?? defaultTracer;
  const traceId =
    jobData.traceId ?? (await deps.eventEmitter.findLatestTraceId?.(runId)) ?? randomUUID();

  let currentTask: PlaybookMoveTaskName | null = null;

  const observer: PlaybookMoveObserver = {
    onTaskStart: async ({ taskName, round }) => {
      currentTask = taskName;
      await activeTracer.startActiveSpan(
        `playbook_move.task.${taskName}`,
        {
          attributes: {
            'aio.run_id': runId,
            'aio.move_id': moveId,
            'aio.move_version_id': versionId,
            'aio.task_name': taskName,
            'aio.round': round,
            'aio.graph_version': PLAYBOOK_MOVE_GRAPH_VERSION,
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
      await delayWithSignal(deps.stepDelayMs ?? 0, deps.signal);
    },
  };

  const graph = buildPlaybookMoveGraph(deps.checkpointer, {
    modelPort: deps.modelPort ?? new FakeMoveBuilderModel({ failRound1: true }),
    persistencePort: deps.moveStore,
    observer,
  });

  const invokeConfig = {
    configurable: { thread_id: runId },
    signal: deps.signal,
  };

  try {
    let result;
    if (jobData.kind === PLAYBOOK_MOVE_START_JOB) {
      await deps.eventEmitter.emit({
        type: 'running',
        runId,
        traceId,
        workerId: deps.workerId,
      });

      result = await graph.invoke(
        {
          moveId: jobData.moveId,
          versionId: jobData.versionId,
          key: jobData.key,
          name: jobData.name,
          versionNumber: jobData.versionNumber,
          mode: jobData.mode,
          sceneNeed: jobData.sceneNeed ?? null,
          initialSpec: jobData.initialSpec,
          ownerNotes: jobData.ownerNotes,
          checklist: jobData.checklist,
          maxRounds: jobData.maxRounds,
        },
        invokeConfig,
      );
    } else if (jobData.kind === PLAYBOOK_MOVE_RESUME_JOB) {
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
    } else if (jobData.kind === PLAYBOOK_MOVE_RETRY_JOB) {
      await deps.moveStore.clearFailure(versionId);
      await deps.eventEmitter.emit({
        type: 'running',
        runId,
        traceId,
        workerId: deps.workerId,
      });

      result = await graph.invoke(null, invokeConfig);
    } else {
      throw new Error('Unsupported playbook move job kind');
    }

    if (isInterrupted(result)) {
      const interrupts = result[INTERRUPT] as Array<{ value?: PlaybookMoveApprovalRequest }>;
      const req = interrupts[0]?.value;
      await deps.eventEmitter.emit({
        type: 'awaiting_approval',
        runId,
        traceId,
        prompt: req?.prompt ?? 'Approve playbook move version',
        interruptId: req?.interruptId,
      });
      return;
    }

    if (result.outcome === 'unapproved') {
      const failedTask: PlaybookMoveTaskName = 'playbook.move.review';
      const failedError = `Checklist did not pass after ${result.reviewRounds.length} rounds`;
      await deps.moveStore.markFailed({
        versionId,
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
      await deps.moveStore.markCancelled?.(versionId);
      await deps.eventEmitter.emit({
        type: 'cancelled',
        runId,
        traceId,
        reason: 'Rejected at approval gate',
      });
      return;
    }

    await deps.eventEmitter.emit({
      type: 'completed',
      runId,
      traceId,
      output: `Playbook move version ${versionId} approved`,
    });
  } catch (error) {
    if (isAbortError(error, deps.signal)) {
      await deps.moveStore.markCancelled?.(versionId);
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
      (jobData.kind === PLAYBOOK_MOVE_RETRY_JOB ? jobData.failedTask : 'playbook.move.draft');
    const failedError = error instanceof Error ? error.message : String(error);

    await deps.moveStore.markFailed({
      versionId,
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
  }
}
