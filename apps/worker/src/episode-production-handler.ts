import { EPISODE_RETRY_JOB, EPISODE_RESUME_JOB, EPISODE_START_JOB } from '@aio/agent-events';
import type { AgentEvent } from '@aio/agent-events';
import type { EpisodeJobData, EpisodeStartInput } from '@aio/agent-events';
import {
  Command,
  DEFAULT_EPISODE_OUTPUT_PLAN,
  FakeEpisodeWriterModel,
  FakeRenderer,
  FakeTts,
  INTERRUPT,
  InMemoryPlaybookPort,
  buildEpisodeProductionGraph,
  isInterrupted,
  selectOutputs,
  type BuildEpisodeProductionGraphOptions,
  type ChecklistItemResult,
  type CompiledEpisodeProductionGraph,
  type EpisodeGateRequest,
  type EpisodeOutsideNeedRequest,
  type EpisodeProductionObserver,
  type EpisodeProductionPersistencePort,
  type EpisodeProductionStartInput,
  type EpisodeStepId,
} from '@aio/domain-agent';
import { SpanStatusCode, trace, type Tracer } from '@opentelemetry/api';
import type pg from 'pg';
import { EpisodeProductionStore, type EpisodeStoreEventInput } from './episode-production-store.js';

const defaultTracer = trace.getTracer('@aio/worker-episode-production');

export interface EpisodeProductionHandlerDeps {
  pool: pg.Pool;
  checkpointer: import('@langchain/langgraph').BaseCheckpointSaver;
  ttsPort?: import('@aio/domain-agent').TtsPort;
  playbookPort?: import('@aio/domain-agent').PlaybookPort;
  rendererPort?: import('@aio/domain-agent').VideoRendererPort;
  modelPort?: import('@aio/domain-agent').EpisodeWriterModelPort;
  store?: EpisodeProductionStore;
  tracer?: Tracer;
  workerId?: string;
  signal?: AbortSignal;
  stepDelayMs?: number;
  mediaDir?: string;
  /** The API's job queue, for the deterministic `episode:<kind>` enqueues. */
  enqueueJob?: (name: string, payload: Record<string, unknown>) => Promise<void>;
  enqueueAdmit?: (payload: Record<string, unknown>) => Promise<void>;
  /** How long a delayed outside-needs recheck waits before it polls again. */
  outsidePollMs?: number;
  /** Publishes each event this handler committed so `episodes.events` streams it (M3). */
  publishEvent?: (event: AgentEvent) => Promise<void>;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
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
  if (signal?.aborted) return true;
  return error instanceof Error && error.name === 'AbortError';
}

function isSuperseded(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'SupersededError' || error.name === 'RunSupersededError';
}

/** The canonical task name carried by a failure the graph raised itself. */
function failedTaskOf(error: unknown): string | null {
  if (error && typeof error === 'object' && 'failedTask' in error) {
    const task = (error as { failedTask?: unknown }).failedTask;
    if (typeof task === 'string') return task;
  }
  return null;
}

/**
 * Executes one `episode:*` job. Starts, resumes, retries, and outside-needs rechecks all dispatch
 * through the fixed graph on the committed `threadId`; the handler never writes the episode
 * itself — every write is the store's compare-and-set (REQ-video-011). An interrupt the graph
 * raises is honoured: a gate pauses the run durably (`markHeld` + `episode:admit`), an outside
 * need schedules a delayed recheck and keeps the slot (REQ-video-005 M1, REQ-video-015 M2).
 */
export async function handleEpisodeProductionJob(
  deps: EpisodeProductionHandlerDeps,
  job: Record<string, unknown>,
): Promise<void> {
  const jobData = job as unknown as EpisodeJobData;
  if (
    jobData.kind !== EPISODE_START_JOB &&
    jobData.kind !== EPISODE_RESUME_JOB &&
    jobData.kind !== EPISODE_RETRY_JOB
  ) {
    return;
  }

  const { episodeId, runId } = jobData;
  const kind: 'start' | 'resume' | 'retry' =
    jobData.kind === EPISODE_START_JOB
      ? 'start'
      : jobData.kind === EPISODE_RESUME_JOB
        ? 'resume'
        : 'retry';
  const recheck = kind === 'resume' && (jobData as { recheck?: boolean }).recheck === true;
  const threadId = jobData.threadId ?? runId;

  const store =
    deps.store ??
    new (await import('./episode-production-store.js')).EpisodeProductionStore(deps.pool, {
      publishEvent: (event) => publishEvent(deps, event),
    });

  // The claim is a database write (or a locking read): a non-superseded error here must reject so
  // `failAbandonedRun` closes the run instead of leaving a `producing` episode behind
  // (REQ-video-021 M6).
  const claim = await store.claimRun({ episodeId, runId, kind, recheck, workerId: deps.workerId });
  if (claim === 'superseded') return;

  const startInput =
    (jobData as { startInput?: EpisodeStartInput }).startInput ??
    (await readStartInput(deps.pool, runId));

  const tracer = deps.tracer ?? defaultTracer;
  let currentTask: string | null = null;

  const observer: EpisodeProductionObserver = {
    onTaskStart: async ({ taskName, step, round }) => {
      currentTask = taskName;
      await tracer.startActiveSpan(
        `episode.task.${taskName}`,
        {
          attributes: {
            'aio.run_id': runId,
            'aio.episode_id': episodeId,
            'aio.task_name': taskName,
            'aio.round': round,
          },
        },
        async (span) => {
          span.setStatus({ code: SpanStatusCode.OK });
          span.end();
        },
      );
      void step;
      await delayWithSignal(deps.stepDelayMs ?? 0, deps.signal);
    },
  };

  const persistence: EpisodeProductionPersistencePort = {
    markStepRunning: (input) => store.markStepRunning(input),
    markStepDone: (input) => store.markStepDone(input),
    saveOutput: async (input) => {
      await store.saveOutput(input);
    },
    saveCuts: async (input) => {
      await store.saveCuts(input);
    },
    updateCutMove: (input) => store.updateCutMove(input),
    markHeld: async (input) => {
      await store.markHeld({ ...input, prompt: gatePrompt(input.step) });
      // The slot is released: admission may start the next waiting episode (REQ-video-005 M1).
      await deps.enqueueAdmit?.({});
    },
    markDone: async (input) => {
      await store.markDone(input);
      await deps.enqueueAdmit?.({});
    },
    markFailed: async (input) => {
      await store.markFailed(input);
      await deps.enqueueAdmit?.({});
    },
  };

  // The approved gate step is the one the owner already released, so a retry never re-holds it.
  const approvedGateStep =
    kind === 'retry'
      ? ((jobData as { approvedGateStep?: EpisodeStepId }).approvedGateStep ?? null)
      : null;

  const committedPlan = startInput?.outputPlan;
  const plan =
    committedPlan && committedPlan.types.length > 0
      ? committedPlan
      : (DEFAULT_EPISODE_OUTPUT_PLAN as unknown as typeof committedPlan);
  const seed: EpisodeProductionStartInput = {
    episodeId,
    seriesId: startInput?.seriesId ?? '',
    channelId: startInput?.channelId ?? '',
    fromStep: startInput?.fromStep ?? 'investigation',
    notes: startInput?.notes ?? null,
    episodeIdea: startInput?.episodeIdea ?? { title: '', question: '', pitch: '' },
    channelBrief: startInput?.channelBrief ?? '',
    outputPlan: plan as unknown as EpisodeProductionStartInput['outputPlan'],
    maxRounds: startInput?.maxRounds ?? 3,
  };

  let outsidePollCount = 0;

  const graphOptions: BuildEpisodeProductionGraphOptions = {
    modelPort: deps.modelPort ?? new FakeEpisodeWriterModel({ failRound1: true }),
    ttsPort: deps.ttsPort ?? new FakeTts({ mediaDir: deps.mediaDir }),
    playbookPort: deps.playbookPort ?? new InMemoryPlaybookPort(),
    rendererPort: deps.rendererPort ?? new FakeRenderer({ mediaDir: deps.mediaDir }),
    persistencePort: persistence,
    observer,
    publishStep: async ({ runId: stepRunId, taskName }) => {
      // The canonical task the node is about to run: a failure before its next step names it
      // exactly (REQ-video-008 M1, REQ-video-021 M3).
      currentTask = taskName;
      await store.appendEvent({ type: 'step', runId: stepRunId, node: taskName });
    },
  };

  const graph: CompiledEpisodeProductionGraph = buildEpisodeProductionGraph(
    deps.checkpointer,
    graphOptions,
  );

  const input = {
    episodeId,
    seriesId: seed.seriesId,
    channelId: seed.channelId,
    runId,
    fromStep: seed.fromStep,
    notes: seed.notes,
    episodeIdea: seed.episodeIdea,
    channelBrief: seed.channelBrief,
    outputPlan: seed.outputPlan,
    outputs: selectOutputs(seed.outputPlan),
    maxRounds: seed.maxRounds,
    produced: {},
    outcome: 'pending' as const,
    approvedGateStep,
  };

  const invokeConfig = {
    configurable: { thread_id: threadId },
    signal: deps.signal,
  };

  try {
    const resolved = await resolveInvokeInput(deps, graph, {
      kind,
      recheck,
      jobData,
      threadId,
      runId,
      input,
    });

    const result = await graph.invoke(
      resolved.input,
      resolved.checkpointId
        ? {
            ...invokeConfig,
            configurable: { ...invokeConfig.configurable, checkpoint_id: resolved.checkpointId },
          }
        : invokeConfig,
    );

    // One `interrupt` ends the invocation, so a graph pauses once per delivery. Honour every
    // interrupt kind the graph raised.
    if (isInterrupted(result)) {
      const interrupts = (result as unknown as Record<string, unknown>)[INTERRUPT] as Array<{
        value?: EpisodeGateRequest | EpisodeOutsideNeedRequest;
      }>;
      const request = interrupts[0]?.value;

      if (request?.kind === 'outside') {
        // The build is the episode's own work: it keeps its slot, the step stays running, and a
        // delayed recheck polls again (REQ-video-015 M2, N2).
        outsidePollCount += 1;
        await store.appendEvent({
          type: 'step',
          runId,
          node: 'episode.material.moves',
          detail: `Waiting for playbook moves (${request.versionIds.length})`,
        });
        await deps.enqueueJob?.(EPISODE_RESUME_JOB, {
          kind: EPISODE_RESUME_JOB,
          episodeId,
          runId,
          threadId,
          recheck: true,
          outsideCount: outsidePollCount,
        });
        return;
      }

      const step = (request as EpisodeGateRequest | undefined)?.step ?? null;
      if (!step) {
        // An interrupt without a recognised request: hold on the step the graph is on.
        return;
      }
      // `markHeld` CAS-writes the episode, step and run in one transaction and refuses when an
      // owner action already moved the episode (REQ-video-020 M1).
      await persistence.markHeld({ episodeId, runId, step });
      return;
    }
  } catch (error) {
    if (isSuperseded(error)) {
      // The owner's write won: stop quietly, no further node, write, or event (REQ-video-011 M2).
      await deps.enqueueAdmit?.({});
      return;
    }
    if (isAbortError(error, deps.signal)) {
      // Owner cancel: the CAS already refused anything we tried to write.
      return;
    }
    const failedTask = failedTaskOf(error) ?? currentTask ?? fallbackFailedTask(jobData, seed);
    const failedError = error instanceof Error ? error.message : String(error);
    try {
      await persistence.markFailed({
        episodeId,
        runId,
        step: stepOfTask(failedTask),
        failedTask,
        failedError,
        checklistExhausted: error instanceof Error && error.name === 'ChecklistExhausted',
      });
    } catch (markError) {
      if (!isSuperseded(markError)) throw markError;
    }
    await deps.enqueueAdmit?.({});
  }
}

/**
 * The input one delivery invokes the graph with (REQ-video-021 M3, M4, M5, REQ-video-008 M2, N1):
 * - a start runs from the committed start input;
 * - a resume resumes the paused interrupt with the owner's stored approval;
 * - a retry re-enters the checkpoint whose next node runs the failed task, so exactly the failed
 *   output kind re-runs and every kind that already succeeded keeps its stored output; a retry of
 *   a stored approval resumes that decision directly (never re-holding the gate), and a thread with
 *   no checkpoint yet runs the committed `startInput`. A checkpointer read error is a job failure,
 *   never "empty thread", so it can never fall back to restarting from `investigation`.
 */
async function resolveInvokeInput(
  deps: EpisodeProductionHandlerDeps,
  graph: CompiledEpisodeProductionGraph,
  context: {
    kind: 'start' | 'resume' | 'retry';
    recheck: boolean;
    jobData: EpisodeJobData;
    threadId: string;
    runId: string;
    input: Parameters<CompiledEpisodeProductionGraph['invoke']>[0];
  },
): Promise<{
  input: Parameters<CompiledEpisodeProductionGraph['invoke']>[0];
  checkpointId?: string;
}> {
  const { kind, recheck, jobData, threadId, runId, input } = context;
  if (kind === 'start') return { input };

  const checkpoint = await deps.checkpointer.getTuple({
    configurable: { thread_id: threadId },
  });

  if (kind === 'resume') {
    // A recheck resumes the outside-need interrupt; a gate resume carries the owner's approval.
    return { input: new Command({ resume: recheck ? { recheck: true } : { approved: true } }) };
  }

  if (!checkpoint) {
    // A retry after a failed initial enqueue has no checkpoint: run the committed start input.
    return { input };
  }
  // A retry runs on the failed attempt's thread with its own new run id, so every checkpointed
  // node's compare-and-set targets the new run (REQ-video-008 M2, REQ-video-021 M1).
  const update = { runId } as Record<string, unknown>;
  const approvedGateStep = (jobData as { approvedGateStep?: EpisodeStepId }).approvedGateStep;
  if (approvedGateStep) {
    // The thread is paused at the gate the owner already released: resume that decision straight
    // into the next step without holding again (REQ-video-021 M3, N2).
    return { input: new Command({ resume: { approved: true }, update }) };
  }
  // Re-enter at the failed task itself: the thread head is now past it (a retry can follow a
  // failure anywhere in the step), so resuming the head would skip the kind that failed while
  // rewinding to the step's first node would replay the kinds that already succeeded
  // (REQ-video-008 M2, N1).
  const failedTask = (jobData as { failedTask?: string }).failedTask;
  const checkpointId = failedTask ? await graph.findReentryCheckpoint(threadId, failedTask) : null;
  if (checkpointId) return { input: new Command({ update }), checkpointId };
  return { input: new Command({ update }) };
}

/** Closes the run of a job BullMQ ended failed or stalled (REQ-video-021 M2). */
export async function failAbandonedEpisodeRun(
  deps: {
    pool: pg.Pool;
    enqueueAdmit?: (payload: Record<string, unknown>) => Promise<void>;
    publishEvent?: (event: AgentEvent) => Promise<void>;
  },
  jobData: { episodeId: string; runId: string },
  reason: string,
): Promise<void> {
  const store = new (await import('./episode-production-store.js')).EpisodeProductionStore(
    deps.pool,
    { publishEvent: deps.publishEvent },
  );
  const event = await store.failAbandonedRun({
    episodeId: jobData.episodeId,
    runId: jobData.runId,
    reason,
  });
  if (event && deps.publishEvent) {
    await deps.publishEvent(event).catch(() => {});
  }
  await deps.enqueueAdmit?.({});
}

function gatePrompt(step: EpisodeStepId): string {
  return `Approve the ${step} outputs`;
}

function stepOfTask(task: string): EpisodeStepId {
  const match = /^episode\.(investigation|script|material|assembly)\./u.exec(task);
  return (match?.[1] as EpisodeStepId | undefined) ?? 'investigation';
}

function fallbackFailedTask(jobData: EpisodeJobData, seed: EpisodeProductionStartInput): string {
  if (jobData.kind === EPISODE_RETRY_JOB) return jobData.failedTask;
  if (jobData.kind === EPISODE_RESUME_JOB) {
    const nextTask = (jobData as { nextTask?: string }).nextTask;
    if (nextTask) return nextTask;
    const pending = seed.outputPlan.types.find((t) => t.step === nextStepAfter(seed.fromStep));
    return `episode.${nextStepAfter(seed.fromStep)}.${pending?.kind ?? 'script'}`;
  }
  const type = seed.outputPlan.types.find((t) => t.step === seed.fromStep);
  return `episode.${seed.fromStep}.${type?.kind ?? 'fact-sheet'}`;
}

function nextStepAfter(step: EpisodeStepId): EpisodeStepId {
  const order: EpisodeStepId[] = ['investigation', 'script', 'material', 'assembly'];
  const index = order.indexOf(step);
  return order[Math.min(order.length - 1, index + 1)] ?? 'script';
}

async function readStartInput(pool: pg.Pool, runId: string): Promise<EpisodeStartInput | null> {
  const res = await pool.query(`SELECT payload FROM run_events WHERE run_id = $1 AND seq = 1`, [
    runId,
  ]);
  const payload = (res.rows[0] as { payload?: { startInput?: EpisodeStartInput } } | undefined)
    ?.payload;
  return payload?.startInput ?? null;
}

/** Publishes one committed run event to Redis so `episodes.events` streams it (M3). */
async function publishEvent(deps: EpisodeProductionHandlerDeps, event: AgentEvent): Promise<void> {
  if (!deps.publishEvent) return;
  try {
    await deps.publishEvent(event);
  } catch {
    // Best effort: the event is committed and replays from Postgres.
  }
}

export type { ChecklistItemResult, EpisodeStoreEventInput };
