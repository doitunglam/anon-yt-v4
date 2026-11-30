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
  type PlaybookMovePersistencePort,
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
  /**
   * Publishes an event the store already committed (the pause/complete write appends it in its
   * transaction). Optional: callers without it fall back to `emit`, which appends a new event.
   */
  publish?(event: AgentEvent): Promise<void>;
}

/** The store write a graph node performed, captured so the handler reports exactly that write. */
type StoreWrite = { wrote: boolean; event: AgentEvent | null };

/** The task each job kind falls back to when it fails before any node started. */
function fallbackTask(jobData: PlaybookMoveJobData): PlaybookMoveTaskName {
  if (jobData.kind === PLAYBOOK_MOVE_RETRY_JOB) {
    return jobData.failedTask as PlaybookMoveTaskName;
  }
  if (jobData.kind === PLAYBOOK_MOVE_RESUME_JOB) {
    return 'playbook.move.finalize';
  }
  return 'playbook.move.draft';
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

function isRunSupersededError(error: unknown): boolean {
  return error instanceof Error && error.name === 'RunSupersededError';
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
            try {
              await deps.eventEmitter.emit({
                type: 'step',
                runId,
                traceId,
                node: taskName,
                detail: `Round ${round}`,
              });
            } catch (emitError) {
              if (!isRunSupersededError(emitError)) {
                throw emitError;
              }
            }
            span.setStatus({ code: SpanStatusCode.OK });
          } finally {
            span.end();
          }
        },
      );
      await delayWithSignal(deps.stepDelayMs ?? 0, deps.signal);
    },
  };

  // The writes the graph nodes perform are captured here: the handler reports (publishes) exactly
  // the event its store write committed, and never performs a second, competing write.
  let readyWrite: StoreWrite = { wrote: false, event: null };
  let approvedWrite: StoreWrite = { wrote: false, event: null };

  const persistencePort: PlaybookMovePersistencePort = {
    saveDraft: async (versionId, draft) => {
      await deps.moveStore.saveDraft(versionId, draft, runId);
    },
    markReadyForApproval: async (input) => {
      readyWrite = await deps.moveStore.markReadyForApproval({ ...input, runId, traceId });
    },
    markApproved: async (input) => {
      approvedWrite = await deps.moveStore.markApproved({ ...input, runId, traceId });
    },
  };

  const graph = buildPlaybookMoveGraph(deps.checkpointer, {
    modelPort: deps.modelPort ?? new FakeMoveBuilderModel({ failRound1: true }),
    persistencePort,
    observer,
  });

  const invokeConfig = {
    configurable: { thread_id: runId },
    signal: deps.signal,
  };

  // Check for superseded start/retry job before running the graph (REQ-playbook-020 M1)
  if (jobData.kind === PLAYBOOK_MOVE_START_JOB || jobData.kind === PLAYBOOK_MOVE_RETRY_JOB) {
    const runStatus = await checkRunStatus(deps.moveStore, runId);
    if (runStatus === 'running' || runStatus === 'awaiting_approval') {
      // Redelivered job on a running or awaiting_approval run is a no-op
      return;
    }
  }

  try {
    let result;
    if (jobData.kind === PLAYBOOK_MOVE_START_JOB) {
      try {
        await deps.eventEmitter.emit({
          type: 'running',
          runId,
          traceId,
          workerId: deps.workerId,
        });
      } catch (emitError) {
        if (isRunSupersededError(emitError)) {
          // The run is already terminal (owner acted before pickup): the job stops quietly
          return;
        }
        throw emitError;
      }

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
      try {
        await deps.eventEmitter.emit({
          type: 'resumed',
          runId,
          traceId,
          approved: jobData.approved,
          note: jobData.note,
        });
      } catch (emitError) {
        if (isRunSupersededError(emitError)) {
          // The run is already terminal: the job stops quietly
          return;
        }
        throw emitError;
      }

      // REQ-playbook-020 M3: Durable owner's approval
      // If this is a retry of a failed finalize (after approve), the checkpoint already has the
      // approval decision. The graph will resume directly into finalize without pausing again.
      const resumeValue = jobData.approved
        ? { approved: true, note: jobData.note }
        : { approved: false, note: jobData.note };

      result = await graph.invoke(new Command({ resume: resumeValue }), invokeConfig);
    } else if (jobData.kind === PLAYBOOK_MOVE_RETRY_JOB) {
      try {
        await deps.eventEmitter.emit({
          type: 'running',
          runId,
          traceId,
          workerId: deps.workerId,
        });
      } catch (emitError) {
        if (isRunSupersededError(emitError)) {
          // The run is already terminal: the job stops quietly
          return;
        }
        throw emitError;
      }

      // REQ-playbook-020 M3: a retry of a failed finalize carries the owner's durable approval —
      // the graph resumes into finalize and never pauses at the approval gate again. When the
      // checkpoint thread is gone, the graph runs from the persisted version spec.
      const durableApproval =
        jobData.kind === PLAYBOOK_MOVE_RETRY_JOB && jobData.failedTask === 'playbook.move.finalize'
          ? ({ approved: true } as const)
          : null;

      let invokeInput: Parameters<typeof graph.invoke>[0] = null;
      if (durableApproval) {
        const spec = await deps.moveStore.readMoveVersionSpec(versionId);
        invokeInput = spec ? { ...spec, durableApproval } : { durableApproval };
      }

      // Retry resumes from checkpoint with the same thread_id
      result = await graph.invoke(invokeInput, invokeConfig);
    } else {
      throw new Error('Unsupported playbook move job kind');
    }

    // Handle graph result
    if (isInterrupted(result)) {
      const interrupts = result[INTERRUPT] as Array<{ value?: PlaybookMoveApprovalRequest }>;
      const req = interrupts[0]?.value;
      if (!readyWrite.wrote) {
        // Superseded: job stops quietly
        return;
      }
      if (readyWrite.event) {
        // The pause write already stored the event: publish exactly that one
        await deps.eventEmitter.publish?.(readyWrite.event);
      } else {
        try {
          await deps.eventEmitter.emit({
            type: 'awaiting_approval',
            runId,
            traceId,
            prompt: req?.prompt ?? 'Approve playbook move version',
            interruptId: req?.interruptId,
          });
        } catch (emitError) {
          if (!isRunSupersededError(emitError)) {
            throw emitError;
          }
        }
      }
      return;
    }

    if (result.outcome === 'unapproved') {
      const failedTask: PlaybookMoveTaskName = 'playbook.move.review';
      const failedError = `Checklist did not pass after ${result.reviewRounds.length} rounds`;
      const writeResult = await deps.moveStore.markFailed({
        versionId,
        failedTask,
        failedError,
        reviewRun: result.reviewRun,
        runId,
        traceId,
      });
      if (!writeResult.wrote) {
        // Superseded: job stops quietly
        return;
      }
      if (writeResult.event) {
        await deps.eventEmitter.publish?.(writeResult.event);
      } else {
        try {
          await deps.eventEmitter.emit({
            type: 'failed',
            runId,
            traceId,
            error: failedError,
            failedTask,
          });
        } catch (emitError) {
          if (!isRunSupersededError(emitError)) {
            throw emitError;
          }
        }
      }
      return;
    }

    if (result.outcome === 'rejected') {
      const writeResult = await deps.moveStore.markCancelled({
        versionId,
        runId,
        traceId,
        reason: 'Rejected at approval gate',
      });
      if (!writeResult.wrote) {
        // Superseded: job stops quietly
        return;
      }
      if (writeResult.event) {
        await deps.eventEmitter.publish?.(writeResult.event);
      } else {
        try {
          await deps.eventEmitter.emit({
            type: 'cancelled',
            runId,
            traceId,
            reason: 'Rejected at approval gate',
          });
        } catch (emitError) {
          if (!isRunSupersededError(emitError)) {
            throw emitError;
          }
        }
      }
      return;
    }

    // Approved outcome: the finalize node's store write already committed the approval
    if (!approvedWrite.wrote) {
      // Superseded: job stops quietly
      return;
    }
    if (approvedWrite.event) {
      await deps.eventEmitter.publish?.(approvedWrite.event);
    } else {
      try {
        await deps.eventEmitter.emit({
          type: 'completed',
          runId,
          traceId,
          output: `Playbook move version ${versionId} approved`,
        });
      } catch (emitError) {
        if (!isRunSupersededError(emitError)) {
          throw emitError;
        }
      }
    }
  } catch (error) {
    if (isAbortError(error, deps.signal)) {
      // Check if run was cancelled by owner (REQ-playbook-016 S5)
      const writeResult = await deps.moveStore.markCancelled({
        versionId,
        runId,
        traceId,
        reason: 'Cancelled via control channel',
      });
      if (writeResult.wrote) {
        if (writeResult.event) {
          await deps.eventEmitter.publish?.(writeResult.event);
        } else {
          try {
            await deps.eventEmitter.emit({
              type: 'cancelled',
              runId,
              traceId,
              reason: 'Cancelled via control channel',
            });
          } catch (emitError) {
            if (!isRunSupersededError(emitError)) {
              throw emitError;
            }
          }
        }
      }
      return;
    }

    // Checkpointer read error on retry/resume fails the job on the expected task (REQ-playbook-020 M4)
    // Never falls back to "empty thread" or restarting from draft.
    const failedTask = currentTask ?? fallbackTask(jobData);
    const failedError = error instanceof Error ? error.message : String(error);

    // For checkpointer read errors, we still attempt to mark failed (compare-and-set will handle superseded)
    const writeResult = await deps.moveStore.markFailed({
      versionId,
      failedTask,
      failedError,
      runId,
      traceId,
    });
    if (!writeResult.wrote) {
      // Superseded: job stops quietly, no event emitted
      return;
    }
    if (writeResult.event) {
      await deps.eventEmitter.publish?.(writeResult.event);
    } else {
      try {
        await deps.eventEmitter.emit({
          type: 'failed',
          runId,
          traceId,
          error: failedError,
          failedTask,
        });
      } catch (emitError) {
        if (!isRunSupersededError(emitError)) {
          throw emitError;
        }
      }
    }
  }
}

async function checkRunStatus(
  moveStore: PlaybookMoveStorePort,
  runId: string,
): Promise<string | null> {
  if (moveStore.isRunStatus) {
    const isRunning = await moveStore.isRunStatus(runId, 'running');
    if (isRunning) return 'running';
    const isAwaitingApproval = await moveStore.isRunStatus(runId, 'awaiting_approval');
    if (isAwaitingApproval) return 'awaiting_approval';
  }
  return null;
}
