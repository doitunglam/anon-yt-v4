import type {
  AgentEvent,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus, SeriesJobQueue } from '../../domain/ports.js';
import { createTestDatabase, outcome, type TestDatabase } from '../../testing/pg-test-db.js';
import { runsOfSeries, seedState, seriesRow } from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

// ROOT-FIX round 4, D5 (specs/changes/series REQ-series-017 M4, M7, N4, N5): when the enqueue
// fails and recording that failure (failQueuedRun) also fails once, the stored reason is still
// the first cause. Real service and Drizzle repository on the gated Postgres pool, so exactly one
// statement can be made to fail.

let t: TestDatabase;
let service: SeriesService;
let channelId: string;

const RECORD_ERROR = 'connection terminated unexpectedly';
let fired: Array<() => boolean> = [];

/** Refuses every job with "redis down"; then fails the next locking statement once. */
function refuse(): never {
  fired.push(t.gate.failNext((sql) => /\bfor\s+(update|share)\b/i.test(sql), RECORD_ERROR).fired);
  throw new Error('redis down');
}

const queue: SeriesJobQueue = {
  enqueueSeriesPlanStart: async (_p: Omit<SeriesPlanStartJobData, 'kind'>) => refuse(),
  enqueueSeriesPlanResume: async (_p: Omit<SeriesPlanResumeJobData, 'kind'>) => refuse(),
  enqueueSeriesPlanRetry: async (_p: Omit<SeriesPlanRetryJobData, 'kind'>) => refuse(),
};
const bus: EventBus = {
  publishEvent: async (_e: AgentEvent) => {},
  publishControl: async (_m: RunControlMessage) => {},
  subscribeRunEvents: async () => async () => {},
};

beforeAll(async () => {
  t = await createTestDatabase();
  service = new SeriesService({
    seriesRepository: new DrizzleSeriesRepository(t.gatedDb),
    channelRepository: new DrizzleChannelRepository(t.gatedDb),
    runRepository: new DrizzleRunRepository(t.gatedDb),
    seriesJobQueue: queue,
    eventBus: bus,
    entityIdGenerator: { nextId: () => randomUUID() },
    idGenerator: { nextRunId: () => `run_${randomUUID()}`, nextTraceId: () => randomUUID() },
    clock: { now: () => new Date() },
  });
  const channels = new ChannelsService({
    channelRepository: new DrizzleChannelRepository(t.db),
    idGenerator: { nextId: () => randomUUID() },
    clock: { now: () => new Date() },
  });
  channelId = (await channels.createChannel({ name: 'Anon Analyst', niche: 'finance' })).id;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function lastEventOf(runId: string) {
  const res = await t.pool.query(
    `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [runId],
  );
  return res.rows[0] as { type: string; payload: Record<string, unknown> } | undefined;
}

async function allErrorsOf(seriesId: string): Promise<string[]> {
  const res = await t.pool.query(
    `SELECT e.payload->>'error' AS error FROM run_events e JOIN runs r ON r.id = e.run_id
     WHERE r.prompt = $1 AND e.payload ? 'error'`,
    [`series-plan:${seriesId}`],
  );
  return res.rows.map((r: { error: string }) => r.error);
}

describe('REQ-series-017 a failed enqueue keeps its first reason (Postgres)', () => {
  it('[REQ-series-017.S15] a failure while recording a failed enqueue keeps the first reason', async () => {
    const a = await service.createSeries({
      channelId,
      title: 'Hidden Balance Sheets',
      topic: 'Leases',
      episodeCount: 3,
    });
    const c = await service.createSeries({
      channelId,
      title: 'Off-Balance Leases',
      topic: 'Leases',
      episodeCount: 3,
    });
    const cRun1 = await seedState(t.pool, c.id, 'failed-task');

    const cases: Array<[string, string, () => Promise<unknown>, string]> = [
      ['ser_a start', a.id, () => service.startPlan({ seriesId: a.id }), 'series.plan.draft'],
      ['ser_c retry', c.id, () => service.retryPlanTask({ seriesId: c.id }), 'series.plan.review'],
    ];
    for (const [name, seriesId, action, task] of cases) {
      fired = [];
      const result = await outcome(action());
      t.gate.disarm();

      expect(
        fired.length > 0 && fired.every((f) => f()),
        `${name}: the recording statement failed`,
      ).toBe(true);
      expect(result.ok, `${name}: the action answers an error`).toBe(false);
      expect(
        (result as { error: Error }).error?.message,
        `${name}: the action answers the first failure`,
      ).toBe('redis down');

      const row = await seriesRow(t.pool, seriesId);
      const runId = String(row?.active_run_id);
      expect(runId, `${name}: a new run was created`).not.toBe(String(cRun1));
      expect(row, `${name}: the series keeps the first reason`).toMatchObject({
        plan_status: 'failed',
        failed_task: task,
        failed_error: 'Could not queue the job: redis down',
      });
      const last = await lastEventOf(runId);
      expect(last?.type, `${name}: the new run ends failed`).toBe('failed');
      expect(last?.payload.error).toBe('Could not queue the job: redis down');
      for (const error of await allErrorsOf(seriesId)) {
        expect(error, `${name}: no stored reason says unknown error`).not.toMatch(/unknown error/i);
      }
      expect(String(row?.failed_error)).not.toMatch(/unknown error/i);
      const live = (await runsOfSeries(t.pool, seriesId)).filter(
        (r) => !['completed', 'failed', 'cancelled'].includes(r.status),
      );
      expect(live, `${name}: no live run`).toEqual([]);
      expect(row?.plan_status).not.toBe('drafting');
    }
  });
});
