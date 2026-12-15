import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import type {
  AgentEvent,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import type {
  ApproveSeriesPlanOutput,
  CreateSeriesInput,
  ReworkSeriesPlanOutput,
  SeriesDetail,
  SeriesSummary,
  StartSeriesPlanOutput,
  UpdateSeriesInput,
} from '@aio/contract';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import type { ApiE2eApp } from './api-e2e-app.js';
import { http } from './channel-api.js';
import type { SeedState } from '../../src/testing/series-pg-fixtures.js';
import { seedState } from '../../src/testing/series-pg-fixtures.js';

/** The parts of `series.create` a caller may send (the route takes `channelId` from the path). */
export type CreateSeriesBody = Omit<CreateSeriesInput, 'channelId'>;

/** Creates a series over HTTP and answers the created detail (the route's success path). */
export async function createSeries(
  e2e: ApiE2eApp,
  channelId: string,
  body: CreateSeriesBody,
): Promise<SeriesDetail> {
  const response = await http(e2e).post(`/channels/${channelId}/series`).send(body).expect(200);
  return response.body as SeriesDetail;
}

export async function getSeries(e2e: ApiE2eApp, seriesId: string): Promise<SeriesDetail> {
  const response = await http(e2e).get(`/series/${seriesId}`).expect(200);
  return response.body as SeriesDetail;
}

export async function listSeries(e2e: ApiE2eApp, channelId: string): Promise<SeriesSummary[]> {
  const response = await http(e2e).get(`/channels/${channelId}/series`).expect(200);
  return response.body as SeriesSummary[];
}

export async function updateSeries(
  e2e: ApiE2eApp,
  seriesId: string,
  body: Omit<UpdateSeriesInput, 'seriesId'>,
): Promise<SeriesDetail> {
  const response = await http(e2e).patch(`/series/${seriesId}`).send(body).expect(200);
  return response.body as SeriesDetail;
}

export async function startPlan(e2e: ApiE2eApp, seriesId: string): Promise<StartSeriesPlanOutput> {
  const response = await http(e2e).post(`/series/${seriesId}/plan`).send({}).expect(200);
  return response.body as StartSeriesPlanOutput;
}

export async function approvePlan(
  e2e: ApiE2eApp,
  seriesId: string,
  note?: string,
): Promise<ApproveSeriesPlanOutput> {
  const response = await http(e2e)
    .post(`/series/${seriesId}/plan/approve`)
    .send(note === undefined ? {} : { note })
    .expect(200);
  return response.body as ApproveSeriesPlanOutput;
}

export async function reworkPlan(
  e2e: ApiE2eApp,
  seriesId: string,
  notes: string,
): Promise<ReworkSeriesPlanOutput> {
  const response = await http(e2e)
    .post(`/series/${seriesId}/plan/rework`)
    .send({ notes })
    .expect(200);
  return response.body as ReworkSeriesPlanOutput;
}

export async function retryPlanTask(
  e2e: ApiE2eApp,
  seriesId: string,
): Promise<{ runId: string; failedTask: string }> {
  const response = await http(e2e).post(`/series/${seriesId}/plan/retry`).send({}).expect(200);
  return response.body as { runId: string; failedTask: string };
}

/** Puts a series into a seeded plan state (the state a job's committed writes leave). */
export function seedSeriesState(
  e2e: ApiE2eApp,
  seriesId: string,
  state: SeedState,
): Promise<string | null> {
  return seedState(e2e.database.pool, seriesId, state);
}

/** Counts the rows of one table that name `entityId` in `column`. */
export async function countRowsWhere(
  e2e: ApiE2eApp,
  table: 'episodes' | 'custom_field_values' | 'series',
  column: string,
  entityId: string,
): Promise<number> {
  const result = await e2e.database.pool.query(
    `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,
    [entityId],
  );
  return (result.rows[0] as { n: number }).n;
}

/** Counts every series row of a channel (rows a refused create must not add). */
export async function countSeries(e2e: ApiE2eApp, channelId: string): Promise<number> {
  const result = await e2e.database.pool.query(
    'SELECT count(*)::int AS n FROM series WHERE channel_id = $1',
    [channelId],
  );
  return (result.rows[0] as { n: number }).n;
}

/** Counts every episode row of a series. */
export function countEpisodes(e2e: ApiE2eApp, seriesId: string): Promise<number> {
  return countRowsWhere(e2e, 'episodes', 'series_id', seriesId);
}

/** Every run row of a series, oldest first. */
export async function runsOfSeries(
  e2e: ApiE2eApp,
  seriesId: string,
): Promise<Array<{ id: string; status: string }>> {
  const result = await e2e.database.pool.query(
    'SELECT id, status FROM runs WHERE prompt = $1 ORDER BY created_at, id',
    [`series-plan:${seriesId}`],
  );
  return result.rows as Array<{ id: string; status: string }>;
}

/** One run's status, or null when no such run exists. */
export async function runStatus(e2e: ApiE2eApp, runId: string): Promise<string | null> {
  const result = await e2e.database.pool.query('SELECT status FROM runs WHERE id = $1', [runId]);
  return (result.rows[0] as { status: string } | undefined)?.status ?? null;
}

/** One run's stored event types in seq order. */
export async function eventTypes(e2e: ApiE2eApp, runId: string): Promise<string[]> {
  const result = await e2e.database.pool.query(
    'SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq',
    [runId],
  );
  return result.rows.map((row: { type: string }) => row.type);
}

/** One run's stored events in seq order, with their payloads. */
export async function storedEvents(
  e2e: ApiE2eApp,
  runId: string,
): Promise<Array<{ seq: number; type: string; payload: Record<string, unknown> }>> {
  const result = await e2e.database.pool.query(
    'SELECT seq, type, payload FROM run_events WHERE run_id = $1 ORDER BY seq',
    [runId],
  );
  return result.rows as Array<{ seq: number; type: string; payload: Record<string, unknown> }>;
}

/** A `series-plan:*` job as BullMQ stored it (job id = the key's suffix). */
export interface SeriesJob {
  jobId: string;
  name: string;
  data: SeriesPlanStartJobData | SeriesPlanResumeJobData | SeriesPlanRetryJobData;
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
 * Reads the jobs BullMQ has stored for one series on the isolated Redis database.
 *
 * The read goes through BullMQ's own `Queue.getJobs`, which walks the queue's state keys and
 * returns only real job hashes: scanning `bull:agent-jobs:*` and calling `HGET` on every key hits
 * the queue's non-hash keys (`…:completed` is a sorted set, `…:events` a stream), so a run that
 * follows another suite on the same Redis database fails with `WRONGTYPE`. Nothing consumes the
 * queue during an API e2e run, so every job this suite enqueues is still there; jobs left by an
 * earlier suite on the same database are filtered out by `seriesId`.
 */
export async function listSeriesJobs(e2e: ApiE2eApp, seriesId: string): Promise<SeriesJob[]> {
  const queue = new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: process.env.REDIS_URL as string },
  });
  try {
    const stored = await queue.getJobs([...JOB_STATES], 0, -1);
    return stored
      .filter((job) => (job.data as { seriesId?: string }).seriesId === seriesId)
      .map((job) => ({
        jobId: job.id as string,
        name: job.name,
        data: job.data as SeriesJob['data'],
      }))
      .sort((a, b) => a.jobId.localeCompare(b.jobId));
  } finally {
    await queue.close();
  }
}

/** Publishes an event on a run's Redis channel, the way the worker does. */
export async function publishRunEvent(redis: Redis, event: AgentEvent): Promise<void> {
  await redis.publish(`run:${event.runId}:events`, JSON.stringify(event));
}

/** Opens a fresh Redis client on the isolated database (the caller closes it). */
export function openRedis(): Redis {
  return new Redis(process.env.REDIS_URL as string);
}
