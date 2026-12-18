import type { APIRequestContext, Locator, Page } from '@playwright/test';
import pg from 'pg';
import { TID, UI } from '../../src/shared/ui/lib/test-ids.js';
import { expect } from './fixtures.js';
import { e2eSlot } from './stack.js';

/**
 * Fixtures and locators shared by the Video journeys (`specs/changes/video/test-plan.md` §2).
 *
 * Channels, series and every owner action go through the real API of the isolation slot, and the
 * browser drives the Episode, Series and Settings pages exactly as the owner would. The helpers
 * that reach past HTTP write only the states the API itself cannot be asked to produce: an approved
 * series plan whose episodes were materialized by a plan run, an episode the worker already paused,
 * failed or left producing, and the ready Playbook move a cut pulls. The worker, the checkpointer
 * and the compare-and-set writes are always the real ones.
 */

export const EPISODE_STEPS = ['investigation', 'script', 'material', 'assembly'] as const;
export type EpisodeStep = (typeof EPISODE_STEPS)[number];

export type EpisodeStatus =
  'planned' | 'waiting' | 'producing' | 'held' | 'failed' | 'cancelled' | 'done';

export type StepState = 'waiting' | 'running' | 'held' | 'done' | 'failed' | 'outdated';

export type OutputStatus = 'drafting' | 'proposed' | 'approved' | 'outdated' | 'skipped' | 'failed';

/** Base URL of the API the web app under test talks to. */
export function apiUrl(): string {
  return e2eSlot().apiUrl;
}

/** Sends one HTTP call and answers the parsed body, failing with the server's own message. */
async function send<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await request.fetch(`${apiUrl()}${path}`, {
    method,
    ...(data === undefined ? {} : { data }),
  });
  if (!response.ok()) {
    throw new Error(`${method} ${path} failed: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

// --- seeding over the API -------------------------------------------------

export interface VideoChannel {
  id: string;
  name: string;
}

/** Creates a finance channel: the preset carries every Stage-4 output kind and a valid plan. */
export async function createFinanceChannel(
  request: APIRequestContext,
  name: string,
): Promise<VideoChannel> {
  const response = await request.post(`${apiUrl()}/channels`, {
    data: { name, niche: 'finance', requestId: crypto.randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as VideoChannel;
}

export interface OutputTypeView {
  id: string;
  name: string;
  kind: string;
  step: string;
  brief: string;
  checklist: string[];
  partChecklist: string[];
  approver: 'owner' | 'agent';
  settings: Record<string, unknown>;
}

export interface ChannelView extends VideoChannel {
  description: string;
  outputPlan: { types: OutputTypeView[]; salvage: 'ai' | 'manual' };
  reviewMap: { steps: Array<{ step: string; mode: 'owner' | 'auto' }>; fullVibe: boolean };
}

export async function readChannel(
  request: APIRequestContext,
  channelId: string,
): Promise<ChannelView> {
  return send<ChannelView>(request, 'GET', `/channels/${channelId}`);
}

/**
 * Sets the approver per output kind over the plan API the channel editor itself calls. The plan is
 * a compare-and-set on the stored one, so the base is the plan as the server reports it now.
 */
export async function setOutputApprovers(
  request: APIRequestContext,
  channelId: string,
  ownerKinds: readonly string[],
): Promise<ChannelView> {
  const channel = await readChannel(request, channelId);
  const types = channel.outputPlan.types.map((type) => ({
    ...type,
    approver: ownerKinds.includes(type.kind) ? ('owner' as const) : ('agent' as const),
  }));
  return send<ChannelView>(request, 'PUT', `/channels/${channelId}/output-plan`, {
    channelId,
    types,
    salvage: channel.outputPlan.salvage,
    basePlan: channel.outputPlan,
  });
}

/** The current episodes-in-production cap. */
export async function readSettings(
  request: APIRequestContext,
): Promise<{ episodesInProduction: number }> {
  return send<{ episodesInProduction: number }>(request, 'GET', '/production/settings');
}

/** Changes the cap the way the Settings page does, admitting waiting episodes on the server. */
export async function setCap(request: APIRequestContext, cap: number): Promise<void> {
  const settings = await send<{ episodesInProduction: number }>(
    request,
    'PUT',
    '/production/settings',
    { episodesInProduction: cap },
  );
  expect(settings.episodesInProduction).toBe(cap);
}

export interface SeededEpisode {
  id: string;
  order: number;
  title: string;
}

export interface SeededSeries {
  channel: VideoChannel;
  seriesId: string;
  seriesTitle: string;
  episodes: SeededEpisode[];
  /** The channel's output types, so a journey can seed rows with the plan's own type ids. */
  outputTypes: OutputTypeView[];
}

export interface SeedSeriesOptions {
  /** Channel name (the finance channel is created fresh for the journey). */
  name: string;
  /** Series title, and the base of every episode title. */
  title: string;
  episodeCount?: number;
  /** Output kinds whose approver is the owner; every other kind is agent-approved. */
  ownerKinds?: readonly string[];
  /** Episode id prefix, so journeys of one slot database never collide. */
  prefix: string;
}

/**
 * Seeds the state a plan run leaves when the owner approved it: the channel and the series are
 * created over the API, then the series gets its approved plan and its materialized `planned`
 * episodes. The plan run itself is the Series layer's subject; here it is the prerequisite.
 */
export async function seedApprovedSeries(
  request: APIRequestContext,
  options: SeedSeriesOptions,
): Promise<SeededSeries> {
  const channel = await createFinanceChannel(request, options.name);
  if (options.ownerKinds !== undefined) {
    await setOutputApprovers(request, channel.id, options.ownerKinds);
  }

  const episodeCount = options.episodeCount ?? 3;
  const created = await send<{ id: string; title: string }>(
    request,
    'POST',
    `/channels/${channel.id}/series`,
    { title: options.title, topic: 'Cost of capital', episodeCount },
  );

  // One random segment per call, so a repeated run (`--repeat-each`) never reuses an episode id.
  const run = crypto.randomUUID().slice(0, 8);
  const episodes: SeededEpisode[] = Array.from({ length: episodeCount }, (_, index) => ({
    id: `${options.prefix}_${run}_ep${index + 1}`,
    order: index + 1,
    title: `${options.title} #${index + 1}`,
  }));
  const plan = {
    premise: `An investigative ${episodeCount}-episode series on "${options.title}".`,
    promise: `Viewers leave "${options.title}" with an evidence-backed mental model of cost of capital.`,
    episodes: episodes.map((episode) => ({
      order: episode.order,
      title: episode.title,
      question: `Why does ${options.title} matter in part ${episode.order}?`,
      pitch: `Part ${episode.order} follows the money through the filings.`,
      demand: 'Owners keep asking what the numbers hide.',
      surprise: 'The footnote is the story.',
      cost: 'A week of filing work.',
    })),
  };

  await withDb(async (client) => {
    await client.query(
      `UPDATE series SET plan_status = 'approved', plan = $2::jsonb, updated_at = NOW() WHERE id = $1`,
      [created.id, JSON.stringify(plan)],
    );
    for (const episode of episodes) {
      await client.query(
        `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'planned')`,
        [
          episode.id,
          created.id,
          channel.id,
          episode.order,
          episode.title,
          plan.episodes[episode.order - 1]!.question,
          plan.episodes[episode.order - 1]!.pitch,
        ],
      );
    }
  });

  await seedReadyMove();

  const channelPlan = await readChannel(request, channel.id);
  return {
    channel,
    seriesId: created.id,
    seriesTitle: created.title,
    episodes,
    outputTypes: channelPlan.outputPlan.types,
  };
}

/**
 * Seeds one ready, approved Playbook move whose required slots are optional, so a cut pulls it and
 * `episode.material.moves` composes without waiting on a build. The move id carries a `-v1` version
 * id, which is the shape a pinned version has, so the cuts table's move link is the move id.
 *
 * Its beat anchors to a spoken number (`REQ-playbook-004 M2`'s real shape) rather than `none`: a
 * pulled move with an anchored beat is exactly the case `episode.material.moves` has to compose, so
 * the journeys prove the anchor the shot list does not write for it instead of seeding it away.
 */
export const READY_MOVE_ID = 'mv_video_ready';
export const READY_MOVE_VERSION_ID = `${READY_MOVE_ID}-v1`;

export async function seedReadyMove(): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO playbook_moves (id, key, name) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO NOTHING`,
      [READY_MOVE_ID, 'annex-figure', 'Annex Figure'],
    );
    await client.query(
      `INSERT INTO playbook_move_versions (
         id, move_id, version_number, status, build_status, intent, evidence_types, use_when,
         avoid_when, carries, family, slots, variants, beats
       )
       VALUES ($1, $2, 1, 'approved', 'ready', $3, $4::jsonb, $5, $6, 'graphic', 'illustration',
               $7::jsonb, $8::jsonb, $9::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        READY_MOVE_VERSION_ID,
        READY_MOVE_ID,
        'Land one defining figure cleanly on screen.',
        JSON.stringify(['magnitude']),
        'A single figure carries the beat.',
        'Comparing multiple figures.',
        JSON.stringify([{ name: 'value', material: 'figure', maxChars: 24, required: false }]),
        JSON.stringify(['default']),
        JSON.stringify([
          { name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 },
        ]),
      ],
    );
  });
}

// --- API reads and owner actions -----------------------------------------

export interface EpisodeOutputView {
  id: string;
  outputTypeId: string;
  step: EpisodeStep;
  kind: string;
  name: string;
  approver: 'agent' | 'owner';
  status: OutputStatus;
  approvedBy: 'agent' | 'owner' | null;
  content: unknown;
  checklist: string[];
  note: string | null;
}

export interface EpisodeStepView {
  step: EpisodeStep;
  state: StepState;
  round: number;
  outputs: EpisodeOutputView[];
}

export interface CutView {
  id: string;
  chapterOrder: number;
  order: number;
  startSec: number;
  endSec: number;
  narration: string;
  sceneNeed: { intent: string; evidence: string };
  moveVersionId: string | null;
  moveUseId: string | null;
  status: string;
}

export interface EpisodeView {
  id: string;
  seriesId: string;
  status: EpisodeStatus;
  linePosition: number | null;
  currentStep: EpisodeStep | null;
  activeRunId: string | null;
  failedTask: string | null;
  failedError: string | null;
  checklistExhausted: boolean;
  topic: { seriesPlanStatus: string };
  steps: EpisodeStepView[];
  cuts: CutView[];
}

/** Reads one episode over the API: the server's own state, never the page's. */
export async function readEpisode(
  request: APIRequestContext,
  episodeId: string,
): Promise<EpisodeView> {
  return send<EpisodeView>(request, 'GET', `/episodes/${episodeId}`);
}

export interface SeriesEpisodeView {
  id: string;
  order: number;
  title: string;
  status: EpisodeStatus;
  linePosition?: number | null;
}

export async function readSeriesEpisodes(
  request: APIRequestContext,
  seriesId: string,
): Promise<SeriesEpisodeView[]> {
  const series = await send<{ episodes: SeriesEpisodeView[] }>(
    request,
    'GET',
    `/series/${seriesId}`,
  );
  return series.episodes;
}

/**
 * Produces an episode over the API. Journeys drive the owner's click through the browser; this is
 * for the episodes a journey only needs in flight before it starts watching one of them.
 */
export async function produceEpisode(
  request: APIRequestContext,
  episodeId: string,
): Promise<{ runId: string }> {
  return send<{ runId: string }>(request, 'POST', `/episodes/${episodeId}/produce`, {});
}

/** The status of one run row (`cancelled` after an owner action, `completed` at the end). */
export async function runStatus(runId: string): Promise<string | null> {
  return withDb(async (client) => {
    const result = await client.query<{ status: string }>('SELECT status FROM runs WHERE id = $1', [
      runId,
    ]);
    return result.rows[0]?.status ?? null;
  });
}

/** The stored events of one run, in seq order (the canonical task names are on `step` events). */
export async function storedEvents(
  runId: string,
): Promise<Array<{ seq: number; type: string; payload: Record<string, unknown> }>> {
  return withDb(async (client) => {
    const result = await client.query<{
      seq: number;
      type: string;
      payload: Record<string, unknown>;
    }>('SELECT seq, type, payload FROM run_events WHERE run_id = $1 ORDER BY seq', [runId]);
    return result.rows;
  });
}

/** The event types one run stored, in order (`queued`, `running`, `step`, `completed`, …). */
export async function eventTypes(runId: string): Promise<string[]> {
  return (await storedEvents(runId)).map((event) => event.type);
}

/** The canonical task names one run stored on its `step` events, in order. */
export async function stepTasks(runId: string): Promise<string[]> {
  return (await storedEvents(runId))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
}

// --- seeding the states only the worker writes ---------------------------

/** Runs `fn` against the run's throwaway database (created and dropped for this slot's run). */
async function withDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: e2eSlot().databaseUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export interface EpisodePatch {
  status?: EpisodeStatus;
  activeRunId?: string | null;
  threadId?: string | null;
  currentStep?: EpisodeStep | null;
  requestedAt?: string | null;
  pendingAction?: Record<string, unknown> | null;
  failedTask?: string | null;
  failedError?: string | null;
  checklistExhausted?: boolean;
  retryCount?: number;
}

/** Writes the episode columns a journey starts from (never a state the journey is proving). */
export async function patchEpisode(episodeId: string, patch: EpisodePatch): Promise<void> {
  const columns: Record<keyof EpisodePatch, string> = {
    status: 'status',
    activeRunId: 'active_run_id',
    threadId: 'thread_id',
    currentStep: 'current_step',
    requestedAt: 'requested_at',
    pendingAction: 'pending_action',
    failedTask: 'failed_task',
    failedError: 'failed_error',
    checklistExhausted: 'checklist_exhausted',
    retryCount: 'retry_count',
  };
  const jsonColumns = new Set<string>(['pending_action']);
  const assignments: string[] = [];
  const values: unknown[] = [episodeId];
  for (const [key, value] of Object.entries(patch) as Array<[keyof EpisodePatch, unknown]>) {
    const column = columns[key];
    values.push(jsonColumns.has(column) ? JSON.stringify(value) : value);
    assignments.push(`${column} = $${values.length}${jsonColumns.has(column) ? '::jsonb' : ''}`);
  }
  if (assignments.length === 0) return;
  assignments.push('updated_at = NOW()');
  await withDb(async (client) => {
    await client.query(`UPDATE episodes SET ${assignments.join(', ')} WHERE id = $1`, values);
  });
}

/** Inserts a run row plus its stored events, the way the worker's own writes leave them. */
export async function seedRun(
  runId: string,
  status: string,
  prompt: string,
  events: Array<{ type: string; payload?: Record<string, unknown> }>,
): Promise<void> {
  await withDb(async (client) => {
    await client.query('INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)', [
      runId,
      status,
      prompt,
    ]);
    for (const [index, event] of events.entries()) {
      await client.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, $2, $3, $4::jsonb, 'trace_seed')`,
        [runId, index + 1, event.type, JSON.stringify(event.payload ?? {})],
      );
    }
  });
}

/**
 * Sets each named step's row state (the rows a worker's step writes leave), creating the episode's
 * four step rows first: every episode has all four from the moment it is produced, and a worker
 * write for a step with no row is superseded, so a seeded episode must have them too.
 */
export async function seedStepStates(
  episodeId: string,
  states: Partial<Record<EpisodeStep, StepState>>,
): Promise<void> {
  await withDb(async (client) => {
    for (const step of EPISODE_STEPS) {
      await client.query(
        `INSERT INTO episode_steps (episode_id, step, state) VALUES ($1, $2, 'waiting')
         ON CONFLICT (episode_id, step) DO NOTHING`,
        [episodeId, step],
      );
    }
    for (const [step, state] of Object.entries(states) as Array<[EpisodeStep, StepState]>) {
      await client.query(
        `UPDATE episode_steps SET state = $3, updated_at = NOW()
          WHERE episode_id = $1 AND step = $2`,
        [episodeId, step, state],
      );
    }
  });
}

export interface SeedOutputInput {
  id: string;
  outputTypeId: string;
  step: EpisodeStep;
  kind: string;
  name: string;
  approver?: 'owner' | 'agent';
  status: OutputStatus;
  approvedBy?: 'owner' | 'agent' | null;
  content?: unknown;
  checklist?: string[];
  note?: string | null;
}

/** Inserts one episode output row in a state the worker would have written. */
export async function seedOutput(episodeId: string, output: SeedOutputInput): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO episode_outputs (
         id, episode_id, output_type_id, step, kind, name, approver, status, approved_by, content,
         checklist, note
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12)
       ON CONFLICT (episode_id, output_type_id) DO UPDATE SET
         status = EXCLUDED.status,
         approver = EXCLUDED.approver,
         approved_by = EXCLUDED.approved_by,
         content = EXCLUDED.content,
         checklist = EXCLUDED.checklist,
         note = EXCLUDED.note,
         updated_at = NOW()`,
      [
        output.id,
        episodeId,
        output.outputTypeId,
        output.step,
        output.kind,
        output.name,
        output.approver ?? 'owner',
        output.status,
        output.approvedBy ?? (output.status === 'approved' ? 'owner' : null),
        output.content === undefined ? null : JSON.stringify(output.content),
        JSON.stringify(output.checklist ?? []),
        output.note ?? null,
      ],
    );
  });
}

/** Removes output rows by kind, to reach a state an earlier attempt would truly have left. */
export async function deleteOutputs(episodeId: string, kinds: readonly string[]): Promise<void> {
  if (kinds.length === 0) return;
  await withDb(async (client) => {
    await client.query(
      `DELETE FROM episode_outputs WHERE episode_id = $1 AND kind = ANY($2::text[])`,
      [episodeId, [...kinds]],
    );
  });
}

export interface SeedCutInput {
  id: string;
  chapterOrder: number;
  order: number;
  narration: string;
  startSec?: number;
  endSec?: number;
  status?: string;
}

/** Inserts episode cuts (the rows a shot list writes). */
export async function seedCuts(episodeId: string, cuts: SeedCutInput[]): Promise<void> {
  await withDb(async (client) => {
    for (const cut of cuts) {
      const startSec = cut.startSec ?? (cut.order - 1) * 2;
      const endSec = cut.endSec ?? startSec + 2;
      await client.query(
        `INSERT INTO cuts (
           id, episode_id, chapter_order, "order", word_start, word_end, start_sec, end_sec,
           narration, scene_need, status
         )
         VALUES ($1, $2, $3, $4, 0, 9, $5, $6, $7, $8::jsonb, $9)
         ON CONFLICT (episode_id, chapter_order, "order") DO NOTHING`,
        [
          cut.id,
          episodeId,
          cut.chapterOrder,
          cut.order,
          startSec,
          endSec,
          cut.narration,
          JSON.stringify({ intent: 'visual proof', evidence: 'magnitude' }),
          cut.status ?? 'planned',
        ],
      );
    }
  });
}

/**
 * The worker's own compare-and-set for one output (REQ-video-011 M1): it may only write while the
 * episode still points at this run and is still `producing`. A journey applies it after the owner's
 * action to prove the in-flight worker write is refused, instead of waiting on a wall clock.
 */
export async function applyWorkerOutputWrite(
  episodeId: string,
  runId: string,
  output: { id: string; outputTypeId: string; step: EpisodeStep; kind: string; name: string },
): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query(
      `INSERT INTO episode_outputs (
         id, episode_id, output_type_id, step, kind, name, approver, status, content, checklist
       )
       SELECT $1, $2, $3, $4, $5, $6, 'owner', 'proposed', '{}'::jsonb, '[]'::jsonb
       WHERE EXISTS (
         SELECT 1 FROM episodes
          WHERE id = $2 AND active_run_id = $7 AND status = 'producing'
       )
       ON CONFLICT (episode_id, output_type_id) DO UPDATE SET
         status = EXCLUDED.status, updated_at = NOW()
       WHERE episode_outputs.status <> 'approved'`,
      [output.id, episodeId, output.outputTypeId, output.step, output.kind, output.name, runId],
    );
    return result.rowCount ?? 0;
  });
}

/**
 * The worker's own "step done, run paused" compare-and-set for a held gate: it writes `held` only
 * while the episode still points at this run and is still `producing` (REQ-video-011 M1, M2).
 */
export async function applyWorkerHoldWrite(
  episodeId: string,
  runId: string,
  step: EpisodeStep,
): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query(
      `UPDATE episodes SET status = 'held', updated_at = NOW()
        WHERE id = $1 AND active_run_id = $2 AND status = 'producing'`,
      [episodeId, runId],
    );
    if ((result.rowCount ?? 0) === 0) return 0;
    await client.query(
      `UPDATE episode_steps SET state = 'held', updated_at = NOW()
        WHERE episode_id = $1 AND step = $2`,
      [episodeId, step],
    );
    return result.rowCount ?? 0;
  });
}

/** A gate on one run row that holds it until the journey releases it. */
export interface RunGate {
  release(): Promise<void>;
  end(): Promise<void>;
}

/**
 * Holds a run row's write lock, so the worker's claim of that run (`SELECT … FOR UPDATE` on
 * `runs`, the first thing an `episode:start` job does) blocks in Postgres instead of advancing.
 *
 * This freezes an episode in the `producing` state the API committed, without a sleep: `start()`
 * resolves only once the lock is held, and the episode stays exactly as the server left it until
 * `release()`. Call it after the run exists — before the queue is released, so the claim has not
 * happened yet.
 */
export async function holdRunRow(runId: string): Promise<RunGate> {
  const client = new pg.Client({ connectionString: e2eSlot().databaseUrl });
  await client.connect();
  await client.query('BEGIN');
  await client.query('SELECT id FROM runs WHERE id = $1 FOR UPDATE', [runId]);

  let released = false;
  return {
    async release() {
      if (released) return;
      released = true;
      await client.query('COMMIT');
    },
    async end() {
      if (!released) {
        released = true;
        await client.query('ROLLBACK').catch(() => undefined);
      }
      await client.end();
    },
  };
}

/** How many episode rows of one series are `waiting` (the queue behind the cap). */
export async function countWaiting(seriesId: string): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM episodes WHERE series_id = $1 AND status = 'waiting'`,
      [seriesId],
    );
    return result.rows[0]!.n;
  });
}

// --- page locators and waits ---------------------------------------------

/** The toast whose message is exactly `message` (stacked toasts never make it ambiguous). */
export function toastMessage(page: Page, message: string): Locator {
  return page
    .getByRole(UI.toastRegion.role, { name: UI.toastRegion.name })
    .getByText(message, { exact: true });
}

/** The toast whose message matches `pattern` (an error prefix, whose reason is the server's). */
export function toastPattern(page: Page, pattern: RegExp): Locator {
  return page.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }).getByText(pattern);
}

/** The episode page's EntityHeader wrapper. */
export function episodeHeader(page: Page): Locator {
  return page.getByRole('main');
}

/** The unified dot-form status pill (`Planned`, `Waiting · 2nd in line`, `Producing`, `Waiting for review`, …). */
export function statusBadge(page: Page): Locator {
  return page.getByTestId(TID.entityStatusBadge);
}

/** The waiting line-position pill (`Waiting · Nth in line`). */
export function linePositionBadge(page: Page): Locator {
  return page.getByTestId(TID.entityStatusBadge).filter({ hasText: /^Waiting ·/ });
}

/** The `Steps` region (`id="steps"`). */
export function stepsSection(page: Page): Locator {
  return page.getByRole(UI.episodeStepsSection.role, {
    name: UI.episodeStepsSection.name,
    exact: true,
  });
}

/** One step item of the episode page (`episode-step-{step}`). */
export function stepCard(page: Page, step: EpisodeStep | 'topic'): Locator {
  return page.getByTestId(TID.episodeStepSection(step));
}

/** The step-1 item, which is the read-only approved series plan. */
export function seriesPlanStep(page: Page): Locator {
  return page.getByTestId(TID.episodeStepSection('topic'));
}

/** One output row inside a step, matched by its exact name. */
export function outputCard(page: Page, step: EpisodeStep, name: string): Locator {
  return stepCard(page, step)
    .getByTestId(TID.episodeOutputRow)
    .filter({ has: page.getByText(name, { exact: true }) });
}

/** The conditional `EpisodeActivityZone` (`episode-activity`). */
export function activityZone(page: Page): Locator {
  return page.getByTestId(TID.episodeActivity);
}

/** The `Live production` SSE zone inside `EpisodeActivityZone`. */
export function liveBanner(page: Page): Locator {
  return page.getByTestId(TID.episodeActivity);
}

/** The failure recovery zone inside `EpisodeActivityZone`. */
export function failureBanner(page: Page): Locator {
  return page.getByTestId(TID.episodeActivity);
}

/** The `Cuts` region (`id="cuts"`). */
export function cutsCard(page: Page): Locator {
  return page.getByRole(UI.episodeCutsSection.role, {
    name: UI.episodeCutsSection.name,
    exact: true,
  });
}

/** Flat cut rows inside `Cuts`. */
export function cutRows(page: Page): Locator {
  return cutsCard(page).getByTestId(TID.episodeCutRow);
}

/** The `Episode preview` player frame (`episode-player`). */
export function episodePlayer(page: Page): Locator {
  return page.getByTestId(TID.episodePlayerFrame);
}

/** The `Episode preview` section (`region` `"Episode preview"`). */
export function previewSection(page: Page): Locator {
  return page.getByRole(UI.episodePreviewSection.role, {
    name: UI.episodePreviewSection.name,
    exact: true,
  });
}

/** The `Download draft` link the episode offers when video draft exists. */
export function draftLink(page: Page): Locator {
  return page.getByRole('link', { name: /^Download draft/ });
}

/** The primary Produce button on the episode header. */
export function produceButton(page: Page): Locator {
  return page.getByRole(UI.produceEpisodeButton.role, {
    name: UI.produceEpisodeButton.name,
    exact: true,
  });
}

/** The Cancel button on the episode header. */
export function cancelButton(page: Page): Locator {
  return page.getByRole(UI.cancelEpisodeButton.role, {
    name: UI.cancelEpisodeButton.name,
    exact: true,
  });
}

/** The `Edit fields` button on the episode header. */
export function editFieldsButton(page: Page): Locator {
  return page.getByRole(UI.editEpisodeFieldsButton.role, {
    name: UI.editEpisodeFieldsButton.name,
    exact: true,
  });
}

/** The `Rework <Step>` trigger button on a started step. */
export function reworkStepButton(page: Page, stepLabel: string): Locator {
  const id = UI.reworkStepButton(stepLabel);
  return page.getByRole(id.role, { name: id.name, exact: true });
}

/** The `Rework step` modal dialog. */
export function reworkStepModal(page: Page): Locator {
  return page.getByRole(UI.reworkStepModal.role, {
    name: UI.reworkStepModal.name,
    exact: true,
  });
}

/** The `Edit fields` modal dialog. */
export function editFieldsModal(page: Page): Locator {
  return page.getByRole(UI.editEpisodeFieldsModal.role, {
    name: UI.editEpisodeFieldsModal.name,
    exact: true,
  });
}

/** The `Planned episodes` card of a series page. */
export function plannedEpisodes(page: Page): Locator {
  return page.getByRole(UI.plannedEpisodesSection.role, {
    name: UI.plannedEpisodesSection.name,
    exact: true,
  });
}

/** One episode row of the series page, matched by the episode title. */
export function seriesEpisodeCard(page: Page, title: string): Locator {
  return plannedEpisodes(page).getByTestId(TID.episodeRow).filter({ hasText: title });
}

/** The series page's plan-status pill. */
export function seriesStatusBadge(page: Page): Locator {
  return page.getByTestId(TID.entityStatusBadge);
}

/** Opens an episode page and waits for its heading to render. */
export async function openEpisode(page: Page, episodeId: string, title: string): Promise<void> {
  await page.goto(`/episodes/${episodeId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** Opens a series page and waits for its header to render. */
export async function openSeries(
  page: Page,
  channelId: string,
  seriesId: string,
  title: string,
): Promise<void> {
  await page.goto(`/channels/${channelId}/series/${seriesId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/**
 * Records every episode SSE request the browser makes, path and query only, so a journey can assert
 * on the reconnects (a bare call, then one carrying `afterSeq`).
 */
export function recordEpisodeEventRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (/\/episodes\/[^/]+\/events/.test(request.url())) {
      requests.push(request.url().replace(/^https?:\/\/[^/]+/, ''));
    }
  });
  return requests;
}

/**
 * Drops the page's open `episodes.events` connection the way a lost connection does:
 * `window.stop()` aborts every in-flight request, including the stream. The page then reconnects on
 * its own, with the last seq it saw (`afterSeq`), so the drop must come after a step has rendered.
 */
export async function dropLiveStream(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.stop();
  });
}
