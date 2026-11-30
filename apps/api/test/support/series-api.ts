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
import type { ApiE2eApp } from './api-e2e-app.js';
import { http } from './channel-api.js';
import type { SeedState } from '../../src/test/series-pg-fixtures.js';
import { seedState } from '../../src/test/series-pg-fixtures.js';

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

/**
 * Reads the jobs BullMQ has stored for one series on the isolated Redis database. Nothing
 * consumes the queue during an API e2e run, so every enqueued job is still there.
 */
export async function listSeriesJobs(e2e: ApiE2eApp, seriesId: string): Promise<SeriesJob[]> {
  const redis = new Redis(process.env.REDIS_URL as string);
  try {
    const jobs: SeriesJob[] = [];
    for (const key of await redis.keys('bull:agent-jobs:*')) {
      const jobId = key.slice('bull:agent-jobs:'.length);
      if (['wait', 'events', 'id', 'meta', 'marker', 'prioritized', 'stalled'].includes(jobId)) {
        continue;
      }
      const raw = await redis.hget(key, 'data');
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { kind?: string; seriesId?: string } & Record<
        string,
        unknown
      >;
      if (parsed.seriesId !== seriesId) continue;
      const name = (await redis.hget(key, 'name')) ?? '';
      jobs.push({ jobId, name, data: parsed as SeriesJob['data'] });
    }
    return jobs.sort((a, b) => a.jobId.localeCompare(b.jobId));
  } finally {
    await redis.quit();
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
