import type { APIRequestContext, Locator, Page } from '@playwright/test';
import pg from 'pg';
import { TID, UI } from '../../src/shared/ui/lib/test-ids.js';
import { expect } from './fixtures.js';
import { e2eSlot } from './stack.js';

/**
 * Fixtures and locators shared by the Playbook journeys (`specs/changes/playbook/test-plan.md` §2).
 *
 * Everything here drives the real stack: moves are seeded over the API of the isolation slot and
 * then browsed, resolved, built, approved, rejected and revised through the browser exactly as the
 * owner would. The helpers that reach past HTTP are the throwaway-database reads/writes below, used
 * only for the states the API itself cannot be asked to produce: a version mid-build on a running
 * run, a failed finalize, or the worker's own compare-and-set after a reject.
 */

/** Base URL of the API the web app under test talks to. */
export function apiUrl(): string {
  return e2eSlot().apiUrl;
}

export interface MoveSlotInput {
  name: string;
  material: 'filing-excerpt' | 'figure' | 'series' | 'headline' | 'phrase';
  maxChars: number | null;
  required: boolean;
}

export interface MoveBeatInput {
  name: string;
  anchor: 'subject-word' | 'number-spoken' | 'clause-start' | 'none';
  timing: 'fast' | 'moderate' | 'slow';
  holdSec: number;
}

export interface MoveBody {
  key: string;
  name: string;
  intent: string;
  evidenceTypes: Array<'source-proof' | 'mechanism' | 'magnitude' | 'consequence' | 'context'>;
  useWhen?: string;
  avoidWhen?: string;
  carries?: 'graphic' | 'text';
  family?: 'document' | 'illustration';
  slots: MoveSlotInput[];
  variants: string[];
  beats: MoveBeatInput[];
  startBuild?: boolean;
}

export interface MoveVersionState {
  id: string;
  moveId: string;
  versionNumber: number;
  status: 'proposed' | 'approved' | 'rejected';
  buildStatus: 'idle' | 'building' | 'ready' | 'failed';
  intent: string;
  variants: string[];
  slots: MoveSlotInput[];
  beats: MoveBeatInput[];
  sample: MoveSampleState | null;
  reviewRun: MoveReviewRunState | null;
  activeRunId: string | null;
  threadId: string | null;
  retryCount: number;
  failedTask: string | null;
  failedError: string | null;
}

export interface MoveDetailState {
  id: string;
  key: string;
  name: string;
  activeVersionId: string | null;
  versions: MoveVersionState[];
}

export interface MoveSampleState {
  narrationText: string;
  variant: string;
  fills: Array<{ slot: string; kind: string; text: string; refs: string[] }>;
  anchors: Array<{ beat: string; wordIndex: number }>;
}

export interface MoveReviewRunState {
  passed: boolean;
  rounds: Array<{
    round: number;
    allPassed: boolean;
    checks: Array<{ criterion: string; passed: boolean; note: string }>;
  }>;
}

export interface MoveUseState {
  id: string;
  moveVersionId: string;
  cutRef: string;
  variant: string;
  fills: Array<{ slot: string; kind: string; text: string; refs: string[] }>;
}

/** A `number-lands` v1 body: the shape every Playbook fixture starts from. */
export function moveBody(overrides: Partial<MoveBody> = {}): MoveBody {
  return {
    key: 'number-lands',
    name: 'Number Lands',
    intent: 'Land one defining figure cleanly on screen.',
    evidenceTypes: ['magnitude'],
    useWhen: 'A single figure carries the beat.',
    avoidWhen: 'Comparing multiple figures.',
    carries: 'graphic',
    family: 'document',
    slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
    variants: ['default', 'compact'],
    beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
    ...overrides,
  };
}

/** The sample the deterministic builder writes for `moveBody()`: one filled `figure` slot. */
export const MOVE_SAMPLE: MoveSampleState = {
  narrationText: 'The primary evidence lands cleanly as the key figure appears on the page.',
  variant: 'default',
  fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: ['S1'] }],
  anchors: [{ beat: 'land', wordIndex: 2 }],
};

export const PASSED_REVIEW: MoveReviewRunState = {
  passed: true,
  rounds: [
    {
      round: 2,
      allPassed: true,
      checks: [{ criterion: 'One beat carries the figure.', passed: true, note: 'Verified.' }],
    },
  ],
};

/** Sends one HTTP call and answers the parsed body, failing with the server's own message. */
async function send<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST',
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

/** Creates a move over the API (its v1 starts `proposed` + `idle`, or building with `startBuild`). */
export async function createMove(
  request: APIRequestContext,
  body: MoveBody,
): Promise<{ move: MoveDetailState; runId: string | null }> {
  return send(request, 'POST', '/playbook/moves', body);
}

export async function listMoveUses(
  request: APIRequestContext,
  versionId: string,
): Promise<MoveUseState[]> {
  return send(request, 'GET', `/playbook/versions/${versionId}/uses`);
}

/**
 * Runs `fn` against the run's throwaway database. The database belongs to this isolation slot
 * (`start-api.ts` created it and drops it when the API exits), so a fixture may seed the states the
 * API itself cannot be asked to produce — a seeded review failure, a second building version, or a
 * run that is still streaming — without touching anyone else's data.
 */
async function withDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: e2eSlot().databaseUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Empties the shared playbook for the next journey. The library is account-wide and has no delete
 * route, so the owner-visible equivalent of "start from nothing" is this cleanup; the slot's
 * advisory lock (`support/fixtures.ts`) makes sure no other journey of this slot is running.
 */
export async function resetPlaybook(): Promise<void> {
  await withDb(async (client) => {
    await client.query('DELETE FROM playbook_moves');
    await client.query("DELETE FROM runs WHERE prompt LIKE 'playbook-move:%'");
  });
}

/** How many moves the shared library holds (the owner-visible list is one per move). */
export async function countMoves(): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM playbook_moves',
    );
    return result.rows[0]!.n;
  });
}

/** How many runs exist (a pulled scene need must enqueue none). */
export async function countRuns(): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM runs');
    return result.rows[0]!.n;
  });
}

interface VersionRow {
  id: string;
  move_id: string;
  version_number: number;
  status: MoveVersionState['status'];
  build_status: MoveVersionState['buildStatus'];
  intent: string;
  variants: string[];
  slots: MoveSlotInput[];
  beats: MoveBeatInput[];
  sample: MoveSampleState | null;
  review_run: MoveReviewRunState | null;
  active_run_id: string | null;
  thread_id: string | null;
  retry_count: number;
  failed_task: string | null;
  failed_error: string | null;
}

/** Reads one version row straight from the run's database (the server's own state). */
export async function readVersion(versionId: string): Promise<MoveVersionState | null> {
  return withDb(async (client) => {
    const result = await client.query<VersionRow>(
      `SELECT id, move_id, version_number, status, build_status, intent, variants, slots, beats,
              sample, review_run, active_run_id, thread_id, retry_count, failed_task, failed_error
         FROM playbook_move_versions WHERE id = $1`,
      [versionId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      moveId: row.move_id,
      versionNumber: row.version_number,
      status: row.status,
      buildStatus: row.build_status,
      intent: row.intent,
      variants: row.variants,
      slots: row.slots,
      beats: row.beats,
      sample: row.sample,
      reviewRun: row.review_run,
      activeRunId: row.active_run_id,
      threadId: row.thread_id,
      retryCount: row.retry_count,
      failedTask: row.failed_task,
      failedError: row.failed_error,
    };
  });
}

/** The columns a seeded version may set (never a value the journey is meant to produce). */
export interface VersionPatch {
  status?: MoveVersionState['status'];
  buildStatus?: MoveVersionState['buildStatus'];
  sample?: MoveSampleState | null;
  reviewRun?: MoveReviewRunState | null;
  activeRunId?: string | null;
  threadId?: string | null;
  retryCount?: number;
  failedTask?: string | null;
  failedError?: string | null;
}

const VERSION_COLUMNS: Record<keyof VersionPatch, string> = {
  status: 'status',
  buildStatus: 'build_status',
  sample: 'sample',
  reviewRun: 'review_run',
  activeRunId: 'active_run_id',
  threadId: 'thread_id',
  retryCount: 'retry_count',
  failedTask: 'failed_task',
  failedError: 'failed_error',
};

const JSON_COLUMNS = new Set<string>(['sample', 'review_run']);

/** Writes the given columns of one version row (a state the journey starts from). */
export async function updateVersion(versionId: string, patch: VersionPatch): Promise<void> {
  const assignments: string[] = [];
  const values: unknown[] = [versionId];
  for (const [key, value] of Object.entries(patch) as Array<[keyof VersionPatch, unknown]>) {
    const column = VERSION_COLUMNS[key];
    values.push(JSON_COLUMNS.has(column) ? JSON.stringify(value) : value);
    assignments.push(`${column} = $${values.length}${JSON_COLUMNS.has(column) ? '::jsonb' : ''}`);
  }
  if (assignments.length === 0) return;
  assignments.push('updated_at = NOW()');
  await withDb(async (client) => {
    await client.query(
      `UPDATE playbook_move_versions SET ${assignments.join(', ')} WHERE id = $1`,
      values,
    );
  });
}

/**
 * Inserts another version of an existing move (v2, …) in a seeded state. A revised version the
 * owner is meant to create comes from the UI instead; this is for the two-version states a journey
 * starts from (an approved v1 next to a building v2).
 */
export async function insertVersion(input: {
  id: string;
  moveId: string;
  versionNumber: number;
  intent: string;
  variants?: string[];
  slots?: MoveSlotInput[];
  beats?: MoveBeatInput[];
  evidenceTypes?: string[];
}): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO playbook_move_versions
         (id, move_id, version_number, status, build_status, intent, evidence_types, slots,
          variants, beats)
       VALUES ($1, $2, $3, 'proposed', 'idle', $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb)`,
      [
        input.id,
        input.moveId,
        input.versionNumber,
        input.intent,
        JSON.stringify(input.evidenceTypes ?? ['magnitude']),
        JSON.stringify(input.slots ?? moveBody().slots),
        JSON.stringify(input.variants ?? ['default', 'compact']),
        JSON.stringify(input.beats ?? moveBody().beats),
      ],
    );
  });
}

/** Inserts a run row and its stored events, the way the owner/worker writes leave them. */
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

/** The status of one run row (`cancelled` after a reject, `completed` after a resume). */
export async function runStatus(runId: string): Promise<string | null> {
  return withDb(async (client) => {
    const result = await client.query<{ status: string }>('SELECT status FROM runs WHERE id = $1', [
      runId,
    ]);
    return result.rows[0]?.status ?? null;
  });
}

/** The stored events of one run, in seq order. */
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

/**
 * The worker's own compare-and-set for "ready for approval" (REQ-playbook-016, REQ-playbook-017):
 * it may only write while the run still owns the version and the version is still `proposed` +
 * `building`. A journey applies it after a reject to prove the in-flight worker write is refused
 * instead of waiting on a wall clock.
 */
export async function applyWorkerReadyWrite(
  versionId: string,
  runId: string,
  reviewRun: MoveReviewRunState,
): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query(
      `UPDATE playbook_move_versions
          SET build_status = 'ready', review_run = $3::jsonb, failed_task = NULL,
              failed_error = NULL, updated_at = NOW()
        WHERE id = $1 AND active_run_id = $2 AND status = 'proposed'
          AND build_status = 'building'`,
      [versionId, runId, JSON.stringify(reviewRun)],
    );
    return result.rowCount ?? 0;
  });
}

/** The toast region (`role="status"`) holding one message. */
export function toast(page: Page, text: string | RegExp): Locator {
  return page.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }).getByText(text);
}

/** A card in the shared library, scoped to the move it is about. */
export function moveCard(page: Page, name: string): Locator {
  return page.getByTestId('playbook-move-card').filter({ has: page.getByRole('heading', { name }) });
}

/** A named region by its accessible region name. */
export function panel(page: Page, heading: string): Locator {
  return page.getByRole('region', { name: heading });
}

/** The detail `EntityHeader` region containing the move `h1`. */
export function detailHeader(page: Page): Locator {
  return page.getByRole('banner').or(page.locator('main')).first();
}

export function statusBadge(page: Page): Locator {
  return page.getByTestId(TID.entityStatusBadge);
}

export function buildStatusBadge(page: Page): Locator {
  return page.getByTestId(TID.moveBuildStatusBadge);
}

/** Waits until the detail header's build status badge reads `label`. */
export async function expectBuildStatus(
  page: Page,
  label: string,
  options: { timeout?: number } = {},
): Promise<void> {
  await expect(buildStatusBadge(page)).toHaveText(label, options);
}

/** The "Build activity" region. */
export function activitySection(page: Page): Locator {
  return page.getByRole(UI.moveActivitySection.role, { name: UI.moveActivitySection.name });
}

/** The "Build activity" Timeline step items. */
export function liveSteps(page: Page): Locator {
  return activitySection(page).getByTestId(TID.moveActivityStep);
}

/** The "Move checklist" region. */
export function checklist(page: Page): Locator {
  return page.getByRole(UI.moveChecklistSection.role, { name: UI.moveChecklistSection.name });
}

/** The "Move uses" region. */
export function moveUses(page: Page): Locator {
  return page.getByRole(UI.moveUsesSection.role, { name: UI.moveUsesSection.name });
}

/** The "Move preview" region. */
export function preview(page: Page): Locator {
  return page.getByRole(UI.movePreviewSection.role, { name: UI.movePreviewSection.name });
}

/** The "Version" Mantine Select combobox. */
export function versionSwitcher(page: Page): Locator {
  return page.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name });
}

/** Selects a version in the Mantine `Version` Select by visible option label (e.g. `v1 (Approved)`). */
export async function selectVersion(page: Page, optionLabel: string | RegExp): Promise<void> {
  await versionSwitcher(page).click();
  await page.getByRole('option', { name: optionLabel }).click();
}

/** Opens a move's detail page and waits for its `h1` heading to render. */
export async function openMove(page: Page, moveId: string, name: string): Promise<void> {
  await page.goto(`/playbook/${moveId}`);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/**
 * Records every Playbook SSE request the browser makes, path and query only, so a journey can
 * assert on the reconnects (a bare call, then one carrying `afterSeq`).
 */
export function recordEventRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (/\/playbook\/versions\/[^/]+\/events/.test(request.url())) {
      requests.push(request.url().replace(/^https?:\/\/[^/]+/, ''));
    }
  });
  return requests;
}

/**
 * Drops the page's open SSE connection the way a lost connection does: `window.stop()` aborts every
 * in-flight request, including the stream. The app then has to reconnect on its own, with the last
 * seq it saw.
 */
export async function dropLiveStream(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.stop();
  });
}
