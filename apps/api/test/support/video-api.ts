import type { AgentEvent } from '@aio/agent-events';
import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import type {
  ApproveEpisodeOutputOutput,
  CancelEpisodeOutput,
  EpisodeCompositionProps,
  EpisodeDetail,
  EpisodeStepId,
  ProductionSettings,
  ProduceEpisodeOutput,
  RetryEpisodeOutput,
} from '@aio/contract';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import type { ApiE2eApp } from './api-e2e-app.js';
import { http } from './channel-api.js';
import { createSeries } from './series-api.js';

/** Every episode status the API reports (design.md → Definitions → Episode status). */
export type EpisodeStatus =
  'planned' | 'waiting' | 'producing' | 'held' | 'failed' | 'cancelled' | 'done';

/** The four production steps in order, as `episodes.get` reports them (REQ-video-001 M1). */
export const EPISODE_STEPS: readonly EpisodeStepId[] = [
  'investigation',
  'script',
  'material',
  'assembly',
];

// --- HTTP routes -----------------------------------------------------------

export async function getEpisode(e2e: ApiE2eApp, episodeId: string): Promise<EpisodeDetail> {
  const response = await http(e2e).get(`/episodes/${episodeId}`).expect(200);
  return response.body as EpisodeDetail;
}

/** The `episodes.produce` success path: HTTP 200 with `{ runId, episode }`. */
export async function produceEpisode(
  e2e: ApiE2eApp,
  episodeId: string,
): Promise<ProduceEpisodeOutput> {
  const response = await http(e2e).post(`/episodes/${episodeId}/produce`).send({}).expect(200);
  return response.body as ProduceEpisodeOutput;
}

export async function approveOutput(
  e2e: ApiE2eApp,
  episodeId: string,
  outputId: string,
  note?: string,
): Promise<ApproveEpisodeOutputOutput> {
  const response = await http(e2e)
    .post(`/episodes/${episodeId}/outputs/${outputId}/approve`)
    .send(note === undefined ? {} : { note })
    .expect(200);
  return response.body as ApproveEpisodeOutputOutput;
}

export async function retryEpisode(e2e: ApiE2eApp, episodeId: string): Promise<RetryEpisodeOutput> {
  const response = await http(e2e).post(`/episodes/${episodeId}/retry`).send({}).expect(200);
  return response.body as RetryEpisodeOutput;
}

export async function cancelEpisode(
  e2e: ApiE2eApp,
  episodeId: string,
): Promise<CancelEpisodeOutput> {
  const response = await http(e2e).post(`/episodes/${episodeId}/cancel`).send({}).expect(200);
  return response.body as CancelEpisodeOutput;
}

/** `episodes.composition` as served: props once `cut-renders` exists, `null` before it does. */
export async function getComposition(
  e2e: ApiE2eApp,
  episodeId: string,
): Promise<EpisodeCompositionProps | null> {
  const response = await http(e2e).get(`/episodes/${episodeId}/composition`).expect(200);
  return response.body as EpisodeCompositionProps | null;
}

export async function getProductionSettings(e2e: ApiE2eApp): Promise<ProductionSettings> {
  const response = await http(e2e).get('/production/settings').expect(200);
  return response.body as ProductionSettings;
}

export async function updateProductionSettings(
  e2e: ApiE2eApp,
  episodesInProduction: number,
): Promise<ProductionSettings> {
  const response = await http(e2e)
    .put('/production/settings')
    .send({ episodesInProduction })
    .expect(200);
  return response.body as ProductionSettings;
}

// --- Fixtures --------------------------------------------------------------

/** A channel with the finance preset plus a series; the two ids a seeded episode needs. */
export interface VideoFixture {
  channelId: string;
  seriesId: string;
}

/**
 * Creates a real channel (finance preset: a valid output plan) and a series over the API, then
 * sets the series' plan status to `approved` the way a committed plan approval leaves it
 * (REQ-video-001 M1: produce requires an approved plan).
 */
export async function createVideoFixture(
  e2e: ApiE2eApp,
  options: {
    channelName: string;
    seriesTitle: string;
    planStatus?: 'none' | 'proposed' | 'approved';
  },
): Promise<VideoFixture> {
  const created = await http(e2e)
    .post('/channels')
    .send({ name: options.channelName, niche: 'finance' })
    .expect(200);
  const channelId = (created.body as { id: string }).id;
  const series = await createSeries(e2e, channelId, { title: options.seriesTitle });
  await e2e.database.pool.query('UPDATE series SET plan_status = $2 WHERE id = $1', [
    series.id,
    options.planStatus ?? 'approved',
  ]);
  return { channelId, seriesId: series.id };
}

/** The start input a run's seq-1 `queued` event carries (REQ-video-020 M2). */
export function startInputFor(
  episode: { id: string; seriesId: string; channelId: string; title: string },
  fromStep: EpisodeStepId = 'investigation',
  notes: string | null = null,
): Record<string, unknown> {
  return {
    episodeId: episode.id,
    seriesId: episode.seriesId,
    channelId: episode.channelId,
    fromStep,
    notes,
    episodeIdea: { title: episode.title, question: 'Question?', pitch: 'Pitch.' },
    channelBrief: 'Finance channel brief',
    outputPlan: { types: [], salvage: 'ai' },
    maxRounds: 3,
  };
}

export interface SeedRunEvent {
  type: string;
  payload?: Record<string, unknown>;
}

export interface SeedRun {
  id: string;
  status: string;
  /** Stored events, in order; seq is 1-based from the array position. */
  events: SeedRunEvent[];
}

export interface SeedOutput {
  id: string;
  step: EpisodeStepId;
  kind: string;
  name: string;
  approver?: 'agent' | 'owner';
  status?: string;
  approvedBy?: 'agent' | 'owner' | null;
  content?: unknown;
  note?: string | null;
  outputTypeId?: string;
}

export interface SeedCut {
  id: string;
  chapterOrder?: number;
  order?: number;
  startSec?: number;
  endSec?: number;
  status?: 'planned' | 'waiting-move' | 'composed';
  moveVersionId?: string | null;
  moveUseId?: string | null;
}

export interface SeedEpisodeOptions {
  id: string;
  status: EpisodeStatus;
  order?: number;
  title?: string;
  /** Null while the episode was never asked to produce; a real instant otherwise. */
  requestedAt?: Date | null;
  run?: SeedRun;
  threadId?: string | null;
  retryCount?: number;
  currentStep?: EpisodeStepId | null;
  pendingAction?: Record<string, unknown> | null;
  failedTask?: string | null;
  failedError?: string | null;
  checklistExhausted?: boolean;
  /** Every step row to store; by default each step's state follows the episode's status. */
  steps?: Array<{ step: EpisodeStepId; state: string; round?: number }>;
  outputs?: SeedOutput[];
  cuts?: SeedCut[];
}

const TERMINAL_EVENT: Partial<Record<EpisodeStatus, string>> = {
  failed: 'failed',
  cancelled: 'cancelled',
  done: 'completed',
};

function defaultRunStatus(status: EpisodeStatus): string {
  switch (status) {
    case 'waiting':
      return 'queued';
    case 'producing':
      return 'running';
    case 'held':
      return 'awaiting_approval';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'done':
      return 'completed';
    default:
      return 'queued';
  }
}

function defaultSteps(
  status: EpisodeStatus,
  currentStep: EpisodeStepId | null,
): Array<{ step: EpisodeStepId; state: string; round: number }> {
  if (status === 'planned') return [];
  const active = currentStep ?? 'investigation';
  const activeIndex = EPISODE_STEPS.indexOf(active);
  return EPISODE_STEPS.map((step, index) => {
    if (status === 'done') return { step, state: 'done', round: 0 };
    if (index === activeIndex) {
      const state =
        status === 'producing'
          ? 'running'
          : status === 'held'
            ? 'held'
            : status === 'failed'
              ? 'failed'
              : 'waiting';
      return { step, state, round: 0 };
    }
    return { step, state: index < activeIndex ? 'done' : 'waiting', round: 0 };
  });
}

/**
 * Writes an episode (and its run, steps, outputs and cuts) the way the committed writes leave it,
 * so a route's response can be asserted against a state the API would itself produce. Every call
 * creates its own rows under the fixture's channel and series, so cases never share data.
 */
export async function seedEpisode(
  e2e: ApiE2eApp,
  fixture: VideoFixture,
  options: SeedEpisodeOptions,
): Promise<{
  episode: { id: string; seriesId: string; channelId: string; title: string };
  runId: string | null;
}> {
  const now = e2e.clock.now();
  const title = options.title ?? `Episode ${options.id}`;
  const episode = {
    id: options.id,
    seriesId: fixture.seriesId,
    channelId: fixture.channelId,
    title,
  };
  const requestedAt =
    options.requestedAt === undefined
      ? options.status === 'planned'
        ? null
        : now
      : options.requestedAt;

  let run = options.run ?? null;
  if (!run && options.status !== 'planned') {
    const runId = `run_${randomUUID()}`;
    const events: SeedRunEvent[] = [
      { type: 'queued', payload: { startInput: startInputFor(episode) } },
      { type: 'running' },
    ];
    const terminal = TERMINAL_EVENT[options.status];
    if (terminal === 'failed') {
      events.push({
        type: 'failed',
        payload: {
          error: options.failedError ?? 'TTS timeout',
          failedTask: options.failedTask ?? 'episode.script.voice-over',
        },
      });
    } else if (terminal) {
      events.push({ type: terminal });
    }
    run = { id: runId, status: defaultRunStatus(options.status), events };
  }

  if (run) {
    await e2e.database.pool.query('INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)', [
      run.id,
      run.status,
      `episode-production:${options.id}`,
    ]);
    for (const [index, event] of run.events.entries()) {
      await e2e.database.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, $2, $3, $4::jsonb, 'trace_seed')`,
        [run.id, index + 1, event.type, JSON.stringify(event.payload ?? {})],
      );
    }
  }

  await e2e.database.pool.query(
    `INSERT INTO episodes (
       id, series_id, channel_id, "order", title, question, pitch, status,
       active_run_id, thread_id, current_step, retry_count, failed_task, failed_error,
       checklist_exhausted, requested_at, pending_action
     )
     VALUES ($1, $2, $3, $4, $5, 'Question?', 'Pitch.', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)`,
    [
      options.id,
      fixture.seriesId,
      fixture.channelId,
      options.order ?? 1,
      title,
      options.status,
      run?.id ?? null,
      options.threadId === undefined ? (run?.id ?? null) : options.threadId,
      options.currentStep === undefined
        ? options.status === 'planned'
          ? null
          : (options.currentStep ?? 'investigation')
        : options.currentStep,
      options.retryCount ?? 0,
      options.failedTask ?? null,
      options.failedError ?? null,
      options.checklistExhausted ?? false,
      requestedAt,
      options.pendingAction ? JSON.stringify(options.pendingAction) : null,
    ],
  );

  const steps = options.steps ?? defaultSteps(options.status, options.currentStep ?? null);
  for (const step of steps) {
    await e2e.database.pool.query(
      `INSERT INTO episode_steps (episode_id, step, state, round, updated_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [options.id, step.step, step.state, step.round ?? 0, now],
    );
  }

  for (const output of options.outputs ?? []) {
    await e2e.database.pool.query(
      `INSERT INTO episode_outputs (
         id, episode_id, output_type_id, step, kind, name, approver, status,
         approved_by, content, checklist, note, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, '[]'::jsonb, $11, $12, $12)`,
      [
        output.id,
        options.id,
        output.outputTypeId ?? `ot_${output.id}`,
        output.step,
        output.kind,
        output.name,
        output.approver ?? 'owner',
        output.status ?? 'drafting',
        output.approvedBy ?? null,
        output.content === undefined ? null : JSON.stringify(output.content),
        output.note ?? null,
        now,
      ],
    );
  }

  for (const [index, cut] of (options.cuts ?? []).entries()) {
    const startSec = cut.startSec ?? index * 1.2;
    const endSec = cut.endSec ?? startSec + 1.2;
    await e2e.database.pool.query(
      `INSERT INTO cuts (
         id, episode_id, chapter_order, "order", word_start, word_end, start_sec, end_sec,
         narration, scene_need, move_version_id, move_use_id, status, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $14)`,
      [
        cut.id,
        options.id,
        cut.chapterOrder ?? 1,
        cut.order ?? index,
        index * 3,
        index * 3 + 3,
        startSec,
        endSec,
        `Narration ${cut.id}`,
        JSON.stringify({ intent: 'Land the figure', evidence: 'magnitude' }),
        cut.moveVersionId ?? null,
        cut.moveUseId ?? null,
        cut.status ?? 'planned',
        now,
      ],
    );
  }

  return { episode, runId: run?.id ?? null };
}

/**
 * Seeds a playbook move, its ready v1 and a recorded use pinned to a cut, so a cut can reference a
 * real version and use (the composition and rework routes read them).
 */
export async function seedMoveUse(
  e2e: ApiE2eApp,
  input: { episodeId: string; cutRef: string; variant?: string },
): Promise<{ moveVersionId: string; moveUseId: string }> {
  const suffix = randomUUID();
  const moveId = `mv_${suffix}`;
  const moveVersionId = `mvv_${suffix}`;
  const moveUseId = `mvu_${suffix}`;
  const now = e2e.clock.now();

  await e2e.database.pool.query('INSERT INTO playbook_moves (id, key, name) VALUES ($1, $2, $3)', [
    moveId,
    `move-${suffix}`,
    'Number Lands',
  ]);
  await e2e.database.pool.query(
    `INSERT INTO playbook_move_versions (
       id, move_id, version_number, status, build_status, intent, evidence_types,
       slots, variants, beats, created_at, updated_at
     )
     VALUES ($1, $2, 1, 'approved', 'ready', 'Land one figure', '["magnitude"]'::jsonb,
       $3::jsonb, '["default"]'::jsonb, $4::jsonb, $5, $5)`,
    [
      moveVersionId,
      moveId,
      JSON.stringify([{ name: 'value', material: 'figure', maxChars: 24, required: true }]),
      JSON.stringify([{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }]),
      now,
    ],
  );
  await e2e.database.pool.query(
    `INSERT INTO playbook_move_uses (
       id, move_version_id, cut_ref, episode_id, variant, fills, anchors, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $8)`,
    [
      moveUseId,
      moveVersionId,
      input.cutRef,
      input.episodeId,
      input.variant ?? 'default',
      JSON.stringify([{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }]),
      JSON.stringify([{ beat: 'land', wordIndex: 3 }]),
      now,
    ],
  );
  return { moveVersionId, moveUseId };
}

// --- Stored rows -----------------------------------------------------------

export interface EpisodeRow {
  id: string;
  status: string;
  active_run_id: string | null;
  thread_id: string | null;
  current_step: string | null;
  retry_count: number;
  failed_task: string | null;
  failed_error: string | null;
  checklist_exhausted: boolean;
  requested_at: Date | null;
  pending_action: Record<string, unknown> | null;
}

export async function episodeRow(e2e: ApiE2eApp, episodeId: string): Promise<EpisodeRow> {
  const result = await e2e.database.pool.query('SELECT * FROM episodes WHERE id = $1', [episodeId]);
  const row = result.rows[0] as EpisodeRow | undefined;
  if (!row) throw new Error(`Episode ${episodeId} is not stored`);
  return row;
}

export async function stepRows(
  e2e: ApiE2eApp,
  episodeId: string,
): Promise<Array<{ step: string; state: string; round: number }>> {
  const result = await e2e.database.pool.query(
    'SELECT step, state, round FROM episode_steps WHERE episode_id = $1 ORDER BY step',
    [episodeId],
  );
  return result.rows as Array<{ step: string; state: string; round: number }>;
}

export async function cutsOfEpisode(
  e2e: ApiE2eApp,
  episodeId: string,
): Promise<
  Array<{ id: string; status: string; move_version_id: string | null; move_use_id: string | null }>
> {
  const result = await e2e.database.pool.query(
    'SELECT id, status, move_version_id, move_use_id FROM cuts WHERE episode_id = $1 ORDER BY id',
    [episodeId],
  );
  return result.rows as Array<{
    id: string;
    status: string;
    move_version_id: string | null;
    move_use_id: string | null;
  }>;
}

/** Counts the recorded MoveUses pinned by an episode's cuts (rows rework must delete). */
export async function countMoveUses(e2e: ApiE2eApp, episodeId: string): Promise<number> {
  const result = await e2e.database.pool.query(
    'SELECT count(*)::int AS n FROM playbook_move_uses WHERE episode_id = $1',
    [episodeId],
  );
  return (result.rows[0] as { n: number }).n;
}

/** Every run the episode ever created, oldest first (a refused action adds none). */
export async function episodeRuns(
  e2e: ApiE2eApp,
  episodeId: string,
): Promise<Array<{ id: string; status: string }>> {
  const result = await e2e.database.pool.query(
    'SELECT id, status FROM runs WHERE prompt = $1 ORDER BY created_at, id',
    [`episode-production:${episodeId}`],
  );
  return result.rows as Array<{ id: string; status: string }>;
}

export async function runStatus(e2e: ApiE2eApp, runId: string): Promise<string | null> {
  const result = await e2e.database.pool.query('SELECT status FROM runs WHERE id = $1', [runId]);
  return (result.rows[0] as { status: string } | undefined)?.status ?? null;
}

export async function eventTypes(e2e: ApiE2eApp, runId: string): Promise<string[]> {
  const result = await e2e.database.pool.query(
    'SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq',
    [runId],
  );
  return result.rows.map((row: { type: string }) => row.type);
}

/** The start input a run's seq-1 `queued` event carries (what a retry or rework copies). */
export async function storedStartInput(
  e2e: ApiE2eApp,
  runId: string,
): Promise<Record<string, unknown>> {
  const result = await e2e.database.pool.query(
    'SELECT payload FROM run_events WHERE run_id = $1 AND seq = 1',
    [runId],
  );
  const payload = (result.rows[0] as { payload: { startInput?: Record<string, unknown> } })
    ?.payload;
  if (!payload?.startInput) throw new Error(`Run ${runId} has no start input`);
  return payload.startInput;
}

// --- Queue -----------------------------------------------------------------

/** Every state a `bull:agent-jobs:*` job can sit in while a suite reads the queue. */
const JOB_STATES = [
  'waiting',
  'active',
  'delayed',
  'prioritized',
  'completed',
  'failed',
  'waiting-children',
] as const;

export interface EpisodeJob {
  jobId: string;
  name: string;
  data: Record<string, unknown>;
}

/**
 * Reads the jobs this app enqueued for episode production on the isolated Redis database.
 *
 * Nothing consumes the queue during an API e2e run, so an action's job is still there. The API
 * only enqueues `episode:admit` (the worker's admission enqueues the run jobs), and its
 * deterministic job id means repeated actions share one job, so a case clears the queue first and
 * then asserts exactly one admission was enqueued.
 */
export async function listEpisodeJobs(e2e: ApiE2eApp): Promise<EpisodeJob[]> {
  void e2e;
  const queue = new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: process.env.REDIS_URL as string, maxRetriesPerRequest: null },
  });
  try {
    const stored = await queue.getJobs([...JOB_STATES], 0, -1);
    return stored
      .filter((job) => job.name.startsWith('episode:'))
      .map((job) => ({
        jobId: job.id as string,
        name: job.name,
        data: job.data as Record<string, unknown>,
      }))
      .sort((a, b) => a.jobId.localeCompare(b.jobId));
  } finally {
    await queue.close();
  }
}

/**
 * Removes the `episode:admit` job so the next action's enqueue is this case's own.
 *
 * Every Video route enqueues that ONE job: its id is the constant `episode-admit`, and BullMQ
 * treats a repeat add of an existing id as a no-op, so "was an admission enqueued?" can only be
 * asked inside a window the test controls — remove it, act, then read it back.
 */
export async function removeEpisodeAdmit(e2e: ApiE2eApp): Promise<void> {
  void e2e;
  const queue = new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: process.env.REDIS_URL as string, maxRetriesPerRequest: null },
  });
  try {
    for (const state of JOB_STATES) {
      const jobs = await queue.getJobs([state], 0, -1);
      for (const job of jobs) {
        if (job.name === 'episode:admit' && job.id !== undefined) await queue.remove(job.id);
      }
    }
  } finally {
    await queue.close();
  }
}

// --- Redis -----------------------------------------------------------------

/** Opens a fresh Redis client on the isolated database (the caller closes it). */
export function openRedis(): Redis {
  return new Redis(process.env.REDIS_URL as string);
}

/** Publishes an event on a run's Redis channel, the way the worker does. */
export async function publishRunEvent(redis: Redis, event: AgentEvent): Promise<void> {
  await redis.publish(`run:${event.runId}:events`, JSON.stringify(event));
}

/**
 * Records the control messages published on `run:{runId}:control` so a cancel can be proved to
 * have asked the worker to stop (REQ-video-019 M2), not only to have closed the run.
 */
export async function captureControl(runId: string): Promise<{
  messages: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}> {
  const subscriber = openRedis();
  const messages: Array<Record<string, unknown>> = [];
  await subscriber.subscribe(`run:${runId}:control`);
  subscriber.on('message', (_channel: string, raw: string) => {
    messages.push(JSON.parse(raw) as Record<string, unknown>);
  });
  return {
    messages,
    close: async () => {
      await subscriber.quit();
    },
  };
}
