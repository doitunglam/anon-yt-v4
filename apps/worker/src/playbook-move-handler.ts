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
  findPlaybookMoveReentryCheckpoint,
  type MoveBuilderModelPort,
  type PlaybookMoveApprovalRequest,
  type PlaybookMoveGraphInput,
  type PlaybookMoveObserver,
  type PlaybookMovePersistencePort,
  type PlaybookMoveTaskName,
} from '@aio/domain-agent';
import type { PlaybookMoveStartInput } from '@aio/agent-events';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { SpanStatusCode, trace, type Tracer } from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import { RunSupersededError } from './run/event-store.js';
import type { PlaybookMoveStorePort } from './playbook-move-store.js';

/** The persisted version spec a retry can run from when its thread has no checkpoint. */
type PersistedMoveSpec = NonNullable<
  Awaited<ReturnType<PlaybookMoveStorePort['readMoveVersionSpec']>>
>;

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

  // The writes the graph nodes perform are captured here: the handler reports (publishes) exactly
  // the event its store write committed, and never performs a second, competing write.
  let readyWrite: StoreWrite = { wrote: false, event: null };
  let approvedWrite: StoreWrite = { wrote: false, event: null };

  const persistencePort: PlaybookMovePersistencePort = {
    saveDraft: async (versionId, draft) => {
      const result = await deps.moveStore.saveDraft(versionId, draft, runId);
      // 0 rows means the owner's write won: stop the graph at once, run no further node
      // (REQ-playbook-016 M3, REQ-playbook-020 N1).
      if (result && !result.wrote) {
        throw new RunSupersededError(runId);
      }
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

  // The checkpoint thread a job resumes: a retry or an approve-resume continues the version's
  // stored checkpoint thread (its own run id is new), everything else is the run's own thread
  // (REQ-playbook-020 M5, N4).
  const threadId =
    jobData.kind === PLAYBOOK_MOVE_RETRY_JOB || jobData.kind === PLAYBOOK_MOVE_RESUME_JOB
      ? (jobData.threadId ?? runId)
      : runId;

  const invokeConfig = {
    configurable: { thread_id: threadId },
    signal: deps.signal,
  };

  // A retry of a failed finalize carries the owner's durable approval, derived from the run's
  // committed state (REQ-playbook-020 M3).
  const durableApproval =
    jobData.kind === PLAYBOOK_MOVE_RETRY_JOB && jobData.failedTask === 'playbook.move.finalize'
      ? ({ approved: true } as const)
      : null;

  // Check for a redelivered job whose run is already past this step (REQ-playbook-020 M1, N1).
  if (
    jobData.kind === PLAYBOOK_MOVE_START_JOB ||
    jobData.kind === PLAYBOOK_MOVE_RETRY_JOB ||
    jobData.kind === PLAYBOOK_MOVE_RESUME_JOB
  ) {
    const runStatus = await checkRunStatus(deps.moveStore, runId);
    // A resume is expected on a paused run; only a run another delivery already claimed
    // (`running`) makes it a no-op. A start/retry is a no-op on either.
    const alreadyPastStep =
      runStatus === 'running' ||
      (runStatus === 'awaiting_approval' && jobData.kind !== PLAYBOOK_MOVE_RESUME_JOB);
    if (alreadyPastStep) {
      // A redelivered job on a run past this step is a no-op that appends nothing.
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

      // REQ-playbook-020 M3, M4: a retry resumes the same checkpoint thread instead of
      // restarting from draft. A checkpointer read error is a job failure, never "no checkpoint".
      const checkpoint = await deps.checkpointer.getTuple({
        configurable: { thread_id: threadId },
      });

      let invokeInput: Parameters<typeof graph.invoke>[0];
      // REQ-playbook-011 M2, N1: a retry re-enters at the task that failed. The thread head may
      // already have moved past that task (the version's thread can still hold the approval pause
      // while the version is recorded as failed at playbook.move.review), and resuming the head
      // would return above the pause without one to approve. The newest checkpoint whose next step
      // is the failed task's node is the re-entry point; `null` means the thread never reached it.
      // A finalize retry keeps the head: its durable approval resumes from the pause itself.
      const reentryCheckpointId =
        checkpoint && !durableApproval
          ? await findPlaybookMoveReentryCheckpoint(
              graph,
              threadId,
              jobData.failedTask as PlaybookMoveTaskName,
            )
          : null;
      if (checkpoint) {
        if (durableApproval) {
          // The thread is paused at the approval gate on this run: resume the stored decision
          // straight into playbook.move.finalize without asking again (REQ-playbook-020 M3).
          invokeInput = new Command({ resume: { approved: true } });
        } else {
          // Continue from the checkpoint: earlier succeeded nodes never re-run
          // (REQ-playbook-011 N1).
          invokeInput = null;
        }
      } else {
        // An empty thread (no checkpoint was ever written) runs from the committed start input
        // (REQ-playbook-020 M4). The persisted version spec is only a last-resort fallback.
        const startInput =
          jobData.startInput ?? (await deps.moveStore.readMoveVersionSpec(versionId));
        invokeInput = startInput
          ? {
              ...toGraphInput(startInput, versionId),
              ...(durableApproval ? { durableApproval } : {}),
            }
          : durableApproval
            ? { durableApproval }
            : null;
      }

      result = await graph.invoke(
        invokeInput,
        reentryCheckpointId
          ? { ...invokeConfig, configurable: { ...invokeConfig.configurable, checkpoint_id: reentryCheckpointId } }
          : invokeConfig,
      );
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
      const failedError = `Checklist did not pass after ${result.reviewRounds.length} round${result.reviewRounds.length === 1 ? '' : 's'}`;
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
    // A refused write or a refused event append means the owner's write won the compare-and-set:
    // the job is superseded, so it runs no further node, writes nothing and rejects nothing
    // (REQ-playbook-016 M3, N4).
    if (isRunSupersededError(error)) {
      return;
    }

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

/**
 * A stored start input as the graph invocation input. The committed start input written by the
 * service carries every field; the persisted-version fallback (`readMoveVersionSpec`) carries only
 * the spec, so the identity fields fall back to the version being retried
 * (REQ-playbook-019 M2, REQ-playbook-020 M4).
 */
function toGraphInput(
  startInput: PlaybookMoveStartInput | PersistedMoveSpec,
  versionId: string,
): PlaybookMoveGraphInput {
  return {
    moveId: startInput.moveId ?? versionId,
    versionId,
    key: startInput.key ?? versionId,
    name: startInput.name ?? versionId,
    versionNumber: startInput.versionNumber ?? 1,
    mode: startInput.mode,
    sceneNeed: 'sceneNeed' in startInput ? (startInput.sceneNeed ?? null) : null,
    initialSpec: startInput.initialSpec,
    ownerNotes: 'ownerNotes' in startInput ? startInput.ownerNotes : undefined,
    checklist: 'checklist' in startInput ? [...startInput.checklist] : [],
    maxRounds: 'maxRounds' in startInput ? startInput.maxRounds : 3,
  };
}

async function checkRunStatus(
  moveStore: PlaybookMoveStorePort,
  runId: string,
): Promise<string | null> {  if (moveStore.isRunStatus) {
    const isRunning = await moveStore.isRunStatus(runId, 'running');
    if (isRunning) return 'running';
    const isAwaitingApproval = await moveStore.isRunStatus(runId, 'awaiting_approval');
    if (isAwaitingApproval) return 'awaiting_approval';
  }
  return null;
}
