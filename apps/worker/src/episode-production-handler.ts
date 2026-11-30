import { EPISODE_RETRY_JOB, EPISODE_RESUME_JOB, EPISODE_START_JOB } from '@aio/agent-events';
import type { EpisodeJobData, EpisodeStartInput } from '@aio/agent-events';
import {
  FakeEpisodeWriterModel,
  FakeRenderer,
  FakeTts,
  InMemoryPlaybookPort,
  buildEpisodeProductionGraph,
  selectOutputs,
  type BuildEpisodeProductionGraphOptions,
  type ChecklistItemResult,
  type CompiledEpisodeProductionGraph,
  type EpisodeProductionObserver,
  type EpisodeProductionPersistencePort,
  type EpisodeProductionStartInput,
  type EpisodeStepId,
} from '@aio/domain-agent';
import { DEFAULT_EPISODE_OUTPUT_PLAN } from '@aio/domain-agent';
import { SpanStatusCode, trace, type Tracer } from '@opentelemetry/api';
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { EpisodeProductionStore } from './episode-production-store.js';

const defaultTracer = trace.getTracer('@aio/worker-episode-production');

const EPISODE_STEP_IDS: EpisodeStepId[] = ['investigation', 'script', 'material', 'assembly'];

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
  return error instanceof Error && error.name === 'SupersededError';
}

/**
 * Executes one `episode:*` job. Starts, resumes, and retries are all dispatched through the fixed
 * graph on the committed `threadId`; the handler never writes the episode itself — every write
 * is the store's compare-and-set (REQ-video-011).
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
  await loadEpisodeRow(deps.pool, episodeId, runId);

  const startInput =
    (jobData as { startInput?: EpisodeStartInput }).startInput ??
    (await readStartInput(deps.pool, runId));

  const threadId = jobData.threadId ?? runId;
  const claim = await claimRun(deps.pool, episodeId, runId, jobData.kind);
  if (claim === 'superseded') return;

  const tracer = deps.tracer ?? defaultTracer;
  const traceId = jobData.traceId ?? (await latestTraceId(deps.pool, runId)) ?? randomUUID();

  const store = deps.store ?? new (await import('./episode-production-store.js')).EpisodeProductionStore(deps.pool);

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
      await delayWithSignal(deps.stepDelayMs ?? 0, deps.signal);
      void step;
    },
  };

  const persistence: EpisodeProductionPersistencePort = {
    markStepRunning: (input) => store.markStepRunning(input),
    saveOutput: async (input) => {
      await store.saveOutput(input);
    },
    saveCuts: async (input) => {
      await store.saveCuts(input);
    },
    updateCutMove: (input) => store.updateCutMove(input),
    markHeld: async (input) => {
      await store.markHeld(input);
      await enqueueOutsideOrGate(deps, { episodeId, runId, step: input.step });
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
    jobData.kind === EPISODE_RETRY_JOB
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

  const graphOptions: BuildEpisodeProductionGraphOptions = {
    modelPort: deps.modelPort ?? new FakeEpisodeWriterModel({ failRound1: true }),
    ttsPort: deps.ttsPort ?? new FakeTts({ mediaDir: deps.mediaDir }),
    playbookPort: deps.playbookPort ?? new InMemoryPlaybookPort(),
    rendererPort: deps.rendererPort ?? new FakeRenderer({ mediaDir: deps.mediaDir }),
    persistencePort: persistence,
    observer,
    publishStep: async ({ runId: stepRunId, taskName }) => {
      await publishStepEvent(deps.pool, stepRunId, taskName);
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
    fromStep: jobData.kind === EPISODE_RESUME_JOB ? seed.fromStep : seed.fromStep,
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

  try {
    let result;
    if (jobData.kind === EPISODE_RESUME_JOB) {
      const resume = (jobData as { approved?: boolean; recheck?: boolean });
      if (resume.recheck) {
        result = await graph.invoke(input, {
          configurable: { thread_id: threadId },
          signal: deps.signal,
        });
      } else {
        result = await graph.invoke(
          { durableApproval: true } as never,
          {
            configurable: { thread_id: threadId },
            signal: deps.signal,
          },
        );
      }
    } else {
      result = await graph.invoke(input as never, {
        configurable: { thread_id: threadId },
        signal: deps.signal,
      });
    }
    void result;
  } catch (error) {
    if (isSuperseded(error)) return;
    if (isAbortError(error, deps.signal)) {
      // Owner cancel: the CAS already refused anything we tried to write.
      return;
    }
    const failedTask = currentTask ?? fallbackFailedTask(jobData, seed.outputPlan);
    const failedError = error instanceof Error ? error.message : String(error);
    const step = stepOfTask(failedTask);
    await store
      .markFailed({
        episodeId,
        runId,
        step,
        failedTask,
        failedError,
        checklistExhausted: error instanceof Error && error.name === 'ChecklistExhausted',
      })
      .catch((markError) => {
        if (!isSuperseded(markError)) throw markError;
      });
    await deps.enqueueAdmit?.({});
  }
}

/** Closes the run of a job BullMQ ended failed or stalled (REQ-video-021 M2). */
export async function failAbandonedEpisodeRun(
  deps: { pool: pg.Pool; enqueueAdmit?: (payload: Record<string, unknown>) => Promise<void> },
  jobData: { episodeId: string; runId: string },
  reason: string,
): Promise<void> {
  const store = new (await import('./episode-production-store.js')).EpisodeProductionStore(deps.pool);
  const event = await store.failAbandonedRun({
    episodeId: jobData.episodeId,
    runId: jobData.runId,
    reason,
  });
  void event;
  await deps.enqueueAdmit?.({});
}

function stepOfTask(task: string): EpisodeStepId {
  const match = /^episode\.(investigation|script|material|assembly)\./u.exec(task);
  return (match?.[1] as EpisodeStepId | undefined) ?? 'investigation';
}

function fallbackFailedTask(jobData: EpisodeJobData, plan: { types: Array<{ step: string }> }): string {
  if (jobData.kind === EPISODE_RETRY_JOB) return jobData.failedTask;
  if (jobData.kind === EPISODE_RESUME_JOB) {
    const nextTask = (jobData as { nextTask?: string }).nextTask;
    if (nextTask) return nextTask;
    return 'episode.script.script';
  }
  const fromStep = (jobData as { startInput?: EpisodeStartInput }).startInput?.fromStep;
  const step = fromStep ?? 'investigation';
  const type = plan.types.find((t) => t.step === step);
  return `episode.${step}.${(type as { kind?: string } | undefined)?.kind ?? 'fact-sheet'}`;
}

async function loadEpisodeRow(pool: pg.Pool, episodeId: string, runId: string): Promise<void> {
  const res = await pool.query(`SELECT active_run_id FROM episodes WHERE id = $1`, [episodeId]);
  const row = res.rows[0] as { active_run_id: string | null } | undefined;
  void runId;
  void row;
}

async function readStartInput(pool: pg.Pool, runId: string): Promise<EpisodeStartInput | null> {
  const res = await pool.query(
    `SELECT payload FROM run_events WHERE run_id = $1 AND seq = 1`,
    [runId],
  );
  const payload = (res.rows[0] as { payload?: { startInput?: EpisodeStartInput } } | undefined)
    ?.payload;
  return payload?.startInput ?? null;
}

async function latestTraceId(pool: pg.Pool, runId: string): Promise<string | null> {
  const res = await pool.query(
    `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [runId],
  );
  return (res.rows[0] as { trace_id: string } | undefined)?.trace_id ?? null;
}

/**
 * Claims a run for this delivery: `queued` → `running` (start) or `queued`/`awaiting_approval` →
 * `running` (resume/retry). A run past its claim is a no-op (REQ-video-021 M1). A non-superseded
 * DB error rejects so `failAbandonedRun` can close it (REQ-video-021 M6).
 */
async function claimRun(
  pool: pg.Pool,
  episodeId: string,
  runId: string,
  kind: string,
): Promise<'claimed' | 'superseded'> {
  const episodeRes = await pool.query(
    `SELECT status, active_run_id FROM episodes WHERE id = $1`,
    [episodeId],
  );
  const episode = episodeRes.rows[0] as
    | { status: string; active_run_id: string | null }
    | undefined;
  if (!episode || episode.active_run_id !== runId) return 'superseded';
  if (!['waiting', 'producing'].includes(episode.status)) return 'superseded';

  const runRes = await pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
  const run = runRes.rows[0] as { status: string } | undefined;
  if (!run) return 'superseded';
  if (['running', 'awaiting_approval', 'completed', 'failed', 'cancelled'].includes(run.status)) {
    // Already claimed or terminal: redelivered job is a no-op.
    if (run.status !== 'awaiting_approval' || kind === EPISODE_START_JOB) return 'superseded';
  }

  const claim = await pool.query(
    `UPDATE runs SET status = 'running', updated_at = NOW()
     WHERE id = $1 AND status IN ('queued', 'awaiting_approval')
     RETURNING id`,
    [runId],
  );
  if (claim.rowCount === 0) return 'superseded';

  await pool.query(
    `UPDATE episodes SET status = 'producing', updated_at = NOW()
     WHERE id = $1 AND active_run_id = $2 AND status IN ('waiting', 'producing')`,
    [episodeId, runId],
  );
  await appendRunEvent(pool, runId, 'running', {});
  return 'claimed';
}

async function appendRunEvent(
  pool: pg.Pool,
  runId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const seqRes = await pool.query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(seq), 0)::int + 1 AS next_seq FROM run_events WHERE run_id = $1`,
    [runId],
  );
  const seq = Number(seqRes.rows[0]?.next_seq ?? 1);
  const traceRes = await pool.query(
    `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [runId],
  );
  const traceId = (traceRes.rows[0] as { trace_id: string } | undefined)?.trace_id ?? 'worker';
  await pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
     VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
     ON CONFLICT (run_id, seq) DO NOTHING`,
    [runId, seq, type, JSON.stringify(payload), traceId],
  );
}

async function publishStepEvent(pool: pg.Pool, runId: string, taskName: string): Promise<void> {
  await appendRunEvent(pool, runId, 'step', { taskName });
}

async function enqueueOutsideOrGate(
  deps: EpisodeProductionHandlerDeps,
  input: { episodeId: string; runId: string; step: EpisodeStepId },
): Promise<void> {
  void input;
  await deps.enqueueAdmit?.({});
}

export type { ChecklistItemResult };
