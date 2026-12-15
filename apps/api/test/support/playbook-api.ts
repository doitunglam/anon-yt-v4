import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import type { PlaybookMoveJobData } from '@aio/agent-events';
import type {
  ApproveMoveVersionOutput,
  BuildMoveVersionOutput,
  CreateMoveInput,
  CreateMoveOutput,
  CreateMoveUseInput,
  ListMoveUsesOutput,
  ListMovesOutput,
  MoveDetail,
  MoveUse,
  MoveVersionDetail,
  ResolveSceneNeedOutput,
  RetryMoveBuildOutput,
  ReviseMoveOutput,
} from '@aio/contract';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { ApiE2eApp } from './api-e2e-app.js';
import { http } from './channel-api.js';

/**
 * The parts of a `playbook.createMove` body a test may override: everything the route's input
 * schema takes, so a fixture can name only what the case is about.
 */
export type CreateMoveBody = CreateMoveInput;

/** A `proposed` + `idle` v1 move body: the shape every Playbook e2e case starts from. */
export function moveBody(overrides: Partial<CreateMoveBody> = {}): CreateMoveBody {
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

/** Creates a move over HTTP and answers the route's output (its success path). */
export async function createMove(e2e: ApiE2eApp, body: CreateMoveBody): Promise<CreateMoveOutput> {
  const response = await http(e2e).post('/playbook/moves').send(body).expect(200);
  return response.body as CreateMoveOutput;
}

export async function listMoves(e2e: ApiE2eApp): Promise<ListMovesOutput> {
  const response = await http(e2e).get('/playbook/moves').expect(200);
  return response.body as ListMovesOutput;
}

export async function getMove(e2e: ApiE2eApp, moveId: string): Promise<MoveDetail> {
  const response = await http(e2e).get(`/playbook/moves/${moveId}`).expect(200);
  return response.body as MoveDetail;
}

export async function resolveSceneNeed(
  e2e: ApiE2eApp,
  body: { intent: string; feel: string; evidence: string; materialKinds: string[] },
): Promise<ResolveSceneNeedOutput> {
  const response = await http(e2e).post('/playbook/resolve-scene-need').send(body).expect(200);
  return response.body as ResolveSceneNeedOutput;
}

export async function buildVersion(
  e2e: ApiE2eApp,
  versionId: string,
  notes?: string,
): Promise<BuildMoveVersionOutput> {
  const response = await http(e2e)
    .post(`/playbook/versions/${versionId}/build`)
    .send(notes === undefined ? {} : { notes })
    .expect(200);
  return response.body as BuildMoveVersionOutput;
}

export async function approveVersion(
  e2e: ApiE2eApp,
  versionId: string,
  note?: string,
): Promise<ApproveMoveVersionOutput> {
  const response = await http(e2e)
    .post(`/playbook/versions/${versionId}/approve`)
    .send(note === undefined ? {} : { note })
    .expect(200);
  return response.body as ApproveMoveVersionOutput;
}

export async function rejectVersion(
  e2e: ApiE2eApp,
  versionId: string,
  note?: string,
): Promise<{ ok: boolean; version: MoveVersionDetail }> {
  const response = await http(e2e)
    .post(`/playbook/versions/${versionId}/reject`)
    .send(note === undefined ? {} : { note })
    .expect(200);
  return response.body as { ok: boolean; version: MoveVersionDetail };
}

export async function reviseMove(
  e2e: ApiE2eApp,
  moveId: string,
  notes: string,
): Promise<ReviseMoveOutput> {
  const response = await http(e2e)
    .post(`/playbook/moves/${moveId}/revise`)
    .send({ notes })
    .expect(200);
  return response.body as ReviseMoveOutput;
}

export async function retryMoveBuild(
  e2e: ApiE2eApp,
  versionId: string,
): Promise<RetryMoveBuildOutput> {
  const response = await http(e2e)
    .post(`/playbook/versions/${versionId}/retry`)
    .send({})
    .expect(200);
  return response.body as RetryMoveBuildOutput;
}

export async function createMoveUse(e2e: ApiE2eApp, body: CreateMoveUseInput): Promise<MoveUse> {
  const response = await http(e2e).post('/playbook/uses').send(body).expect(200);
  return response.body as MoveUse;
}

export async function listMoveUses(e2e: ApiE2eApp, versionId: string): Promise<ListMoveUsesOutput> {
  const response = await http(e2e).get(`/playbook/versions/${versionId}/uses`).expect(200);
  return response.body as ListMoveUsesOutput;
}

/** The row a version is stored as (what a refused call must leave untouched). */
export interface StoredVersion {
  id: string;
  moveId: string;
  versionNumber: number;
  status: string;
  buildStatus: string;
  intent: string;
  notes: string | null;
  activeRunId: string | null;
  threadId: string | null;
  retryCount: number;
  failedTask: string | null;
  failedError: string | null;
  reviewRun: unknown;
  sample: unknown;
  updatedAt: string;
}

interface StoredVersionRow {
  id: string;
  move_id: string;
  version_number: number;
  status: string;
  build_status: string;
  intent: string;
  notes: string | null;
  active_run_id: string | null;
  thread_id: string | null;
  retry_count: number;
  failed_task: string | null;
  failed_error: string | null;
  review_run: unknown;
  sample: unknown;
  updated_at: Date;
}

export async function readVersion(
  e2e: ApiE2eApp,
  versionId: string,
): Promise<StoredVersion | null> {
  const result = await e2e.database.pool.query<StoredVersionRow>(
    `SELECT id, move_id, version_number, status, build_status, intent, notes, active_run_id,
            thread_id, retry_count, failed_task, failed_error, review_run, sample, updated_at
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
    notes: row.notes,
    activeRunId: row.active_run_id,
    threadId: row.thread_id,
    retryCount: row.retry_count,
    failedTask: row.failed_task,
    failedError: row.failed_error,
    reviewRun: row.review_run,
    sample: row.sample,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The stored version, refusing to hand back a missing row (a seeded version always exists). */
export async function requireVersion(e2e: ApiE2eApp, versionId: string): Promise<StoredVersion> {
  const version = await readVersion(e2e, versionId);
  if (!version) {
    throw new Error(`Move version "${versionId}" is not stored`);
  }
  return version;
}

/** The state a version is seeded in: the columns the seeded/worker writes leave behind. */
export interface VersionPatch {
  status?: string;
  buildStatus?: string;
  notes?: string | null;
  activeRunId?: string | null;
  threadId?: string | null;
  retryCount?: number;
  failedTask?: string | null;
  failedError?: string | null;
  reviewRun?: unknown;
  sample?: unknown;
}

const VERSION_COLUMNS: Record<keyof VersionPatch, string> = {
  status: 'status',
  buildStatus: 'build_status',
  notes: 'notes',
  activeRunId: 'active_run_id',
  threadId: 'thread_id',
  retryCount: 'retry_count',
  failedTask: 'failed_task',
  failedError: 'failed_error',
  reviewRun: 'review_run',
  sample: 'sample',
};

const JSON_COLUMNS = new Set<string>(['review_run', 'sample']);

/** Writes the given columns of one version row straight into Postgres (a seeded state). */
export async function updateVersion(
  e2e: ApiE2eApp,
  versionId: string,
  patch: VersionPatch,
): Promise<void> {
  const assignments: string[] = [];
  const values: unknown[] = [versionId];
  for (const [key, value] of Object.entries(patch) as Array<[keyof VersionPatch, unknown]>) {
    const column = VERSION_COLUMNS[key];
    values.push(JSON_COLUMNS.has(column) ? JSON.stringify(value) : value);
    assignments.push(`${column} = $${values.length}${JSON_COLUMNS.has(column) ? '::jsonb' : ''}`);
  }
  if (assignments.length === 0) return;
  assignments.push('updated_at = NOW()');
  await e2e.database.pool.query(
    `UPDATE playbook_move_versions SET ${assignments.join(', ')} WHERE id = $1`,
    values,
  );
}

/** A minimal valid beat set for a seeded version (`MoveBeatSchema` needs at least one beat). */
export const DEFAULT_BEATS = [
  { name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 },
] as const;

/** A minimal valid slot set for a seeded version. */
export const DEFAULT_SLOTS = [
  { name: 'value', material: 'figure', maxChars: 24, required: true },
] as const;

/** Inserts an extra version row of an existing move (v2, v3, …) in a seeded state. */
export async function insertVersion(
  e2e: ApiE2eApp,
  input: {
    id: string;
    moveId: string;
    versionNumber: number;
    intent: string;
    evidenceTypes?: string[];
    useWhen?: string;
    avoidWhen?: string;
    carries?: string;
    family?: string;
    slots?: unknown[];
    variants?: string[];
    beats?: unknown[];
  } & VersionPatch,
): Promise<void> {
  await e2e.database.pool.query(
    `INSERT INTO playbook_move_versions
       (id, move_id, version_number, status, build_status, intent, evidence_types, use_when,
        avoid_when, carries, family, slots, variants, beats, sample, review_run, notes,
        active_run_id, thread_id, retry_count, failed_task, failed_error)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12::jsonb, $13::jsonb,
             $14::jsonb, $15::jsonb, $16::jsonb, $17, $18, $19, $20, $21, $22)`,
    [
      input.id,
      input.moveId,
      input.versionNumber,
      input.status ?? 'proposed',
      input.buildStatus ?? 'idle',
      input.intent,
      JSON.stringify(input.evidenceTypes ?? ['magnitude']),
      input.useWhen ?? '',
      input.avoidWhen ?? '',
      input.carries ?? 'graphic',
      input.family ?? 'document',
      JSON.stringify(input.slots ?? []),
      JSON.stringify(input.variants ?? ['default']),
      JSON.stringify(input.beats ?? DEFAULT_BEATS),
      JSON.stringify(input.sample ?? null),
      JSON.stringify(input.reviewRun ?? null),
      input.notes ?? null,
      input.activeRunId ?? null,
      input.threadId ?? null,
      input.retryCount ?? 0,
      input.failedTask ?? null,
      input.failedError ?? null,
    ],
  );
}

/** Inserts a run row and its stored events, the way the owner/worker writes leave them. */
export async function seedRun(
  e2e: ApiE2eApp,
  runId: string,
  status: string,
  events: Array<{ type: string; payload?: Record<string, unknown> }>,
): Promise<void> {
  await e2e.database.pool.query(
    `INSERT INTO runs (id, status, prompt) VALUES ($1, $2, 'playbook-move:seed')`,
    [runId, status],
  );
  for (const [index, event] of events.entries()) {
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, $2, $3, $4::jsonb, 'trace_seed')`,
      [runId, index + 1, event.type, JSON.stringify(event.payload ?? {})],
    );
  }
}

export async function appendRunEvent(
  e2e: ApiE2eApp,
  runId: string,
  type: string,
  payload: Record<string, unknown> = {},
): Promise<number> {
  const result = await e2e.database.pool.query<{ next: number }>(
    `SELECT coalesce(max(seq), 0)::int + 1 AS next FROM run_events WHERE run_id = $1`,
    [runId],
  );
  const seq = result.rows[0]!.next;
  await e2e.database.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, $2, $3, $4::jsonb, 'trace_seed')`,
    [runId, seq, type, JSON.stringify(payload)],
  );
  return seq;
}

export async function runStatus(e2e: ApiE2eApp, runId: string): Promise<string | null> {
  const result = await e2e.database.pool.query<{ status: string }>(
    'SELECT status FROM runs WHERE id = $1',
    [runId],
  );
  return result.rows[0]?.status ?? null;
}

export async function setRunStatus(e2e: ApiE2eApp, runId: string, status: string): Promise<void> {
  await e2e.database.pool.query('UPDATE runs SET status = $2 WHERE id = $1', [runId, status]);
}

export interface StoredEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

export async function storedEvents(e2e: ApiE2eApp, runId: string): Promise<StoredEvent[]> {
  const result = await e2e.database.pool.query<StoredEvent>(
    'SELECT seq, type, payload FROM run_events WHERE run_id = $1 ORDER BY seq',
    [runId],
  );
  return result.rows;
}

/** Every move row (rows a refused create must not add). */
export async function countMoves(e2e: ApiE2eApp): Promise<number> {
  const result = await e2e.database.pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM playbook_moves',
  );
  return result.rows[0]!.n;
}

export async function countMovesWithKey(e2e: ApiE2eApp, key: string): Promise<number> {
  const result = await e2e.database.pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM playbook_moves WHERE key = $1',
    [key],
  );
  return result.rows[0]!.n;
}

export async function countVersions(e2e: ApiE2eApp, moveId: string): Promise<number> {
  const result = await e2e.database.pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM playbook_move_versions WHERE move_id = $1',
    [moveId],
  );
  return result.rows[0]!.n;
}

export async function countMoveUses(e2e: ApiE2eApp, versionId: string): Promise<number> {
  const result = await e2e.database.pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM playbook_move_uses WHERE move_version_id = $1',
    [versionId],
  );
  return result.rows[0]!.n;
}

/**
 * The runs whose prompt matches a Playbook pattern (`playbook-move:<key-or-moveId>:v<n>` for a
 * build, `playbook-move:retry:<versionId>:v<n>:<retryCount>` for a retry), oldest first. A
 * refused action must add none of them.
 */
export async function runsLike(
  e2e: ApiE2eApp,
  promptPattern: string,
): Promise<Array<{ id: string; status: string }>> {
  const result = await e2e.database.pool.query<{ id: string; status: string }>(
    'SELECT id, status FROM runs WHERE prompt LIKE $1 ORDER BY created_at, id',
    [promptPattern],
  );
  return result.rows;
}

/** One stored Playbook job, as BullMQ holds it (job id = the deterministic key). */
export interface PlaybookJob {
  jobId: string;
  name: string;
  data: PlaybookMoveJobData;
}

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

/**
 * Reads the `playbook-move:*` jobs BullMQ has stored on the isolated Redis database.
 *
 * The read goes through BullMQ's own `Queue.getJobs`, which walks the queue's state keys and
 * returns only real job hashes: scanning `bull:agent-jobs:*` and calling `HGET` on every key hits
 * the queue's non-hash keys (`…:completed` is a sorted set, `…:events` a stream), so a run that
 * follows another suite on the same Redis database fails with `WRONGTYPE`. Nothing consumes the
 * queue during an API e2e run, so every job this suite enqueues is still there; jobs left by an
 * earlier suite on the same database are filtered out by their `playbook-move:` kind and, where a
 * case needs it, by version.
 */
export async function listPlaybookJobs(): Promise<PlaybookJob[]> {
  const queue = new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: process.env.REDIS_URL as string },
  });
  try {
    const stored = await queue.getJobs([...JOB_STATES], 0, -1);
    return stored
      .filter((job) => {
        const kind = (job.data as { kind?: string }).kind;
        return typeof kind === 'string' && kind.startsWith('playbook-move:');
      })
      .map((job) => ({
        jobId: job.id as string,
        name: job.name,
        data: job.data as PlaybookMoveJobData,
      }))
      .sort((a, b) => a.jobId.localeCompare(b.jobId));
  } finally {
    await queue.close();
  }
}

/** The jobs enqueued for one move version, in job-id order. */
export function jobsOfVersion(jobs: PlaybookJob[], versionId: string): PlaybookJob[] {
  return jobs.filter((job) => job.data.versionId === versionId);
}

/** The jobs of one Playbook kind enqueued for one move version. */
export function jobsOfVersionKind(
  jobs: PlaybookJob[],
  versionId: string,
  kind: PlaybookMoveJobData['kind'],
): PlaybookJob[] {
  return jobsOfVersion(jobs, versionId).filter((job) => job.data.kind === kind);
}

/** Opens a fresh Redis client on the isolated database (the caller closes it). */
export function openRedis(): Redis {
  return new Redis(process.env.REDIS_URL as string);
}

/**
 * The worker's `markReadyForApproval` compare-and-set (REQ-playbook-016 M1): it may only write
 * while the run still owns the version and the version is still `proposed` + `building`, so a
 * version the owner just rejected updates 0 rows and stays rejected.
 */
export async function applyWorkerReadyWrite(
  e2e: ApiE2eApp,
  versionId: string,
  runId: string,
  reviewRun: unknown,
): Promise<number> {
  const result = await e2e.database.pool.query(
    `UPDATE playbook_move_versions
     SET build_status = 'ready', review_run = $3::jsonb, failed_task = NULL, failed_error = NULL,
         updated_at = NOW()
     WHERE id = $1 AND active_run_id = $2 AND status = 'proposed' AND build_status = 'building'`,
    [versionId, runId, JSON.stringify(reviewRun)],
  );
  return result.rowCount ?? 0;
}

/** A passing checklist the worker persists with `markReadyForApproval`. */
export const PASSED_REVIEW = {
  passed: true,
  rounds: [{ round: 1, allPassed: true, checks: [{ criterion: 'C1', passed: true, note: 'OK' }] }],
};

/** A checklist-exhausted stop: `maxRounds` with unticked items. */
export const FAILED_REVIEW = {
  passed: false,
  rounds: [
    { round: 3, allPassed: false, checks: [{ criterion: 'C1', passed: false, note: 'No' }] },
  ],
};
