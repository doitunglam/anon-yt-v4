import type {
  AgentEvent,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus, SeriesJobQueue } from '../../domain/ports.js';
import { createTestDatabase, outcome, type TestDatabase } from '../../testing/pg-test-db.js';
import { insertEpisodes, seedState, seriesRow } from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

// ROOT-FIX round 2, B5 (specs/changes/series REQ-series-011 M5): a Retry after a failed enqueue
// must be able to run, so the retry job carries the failed attempt's start input. Real service and
// Drizzle repository on Postgres; the queue double records every attempted payload and can refuse.

let t: TestDatabase;
let service: SeriesService;
let channelId: string;

type StartPayload = Omit<SeriesPlanStartJobData, 'kind'>;
const attemptedStarts: StartPayload[] = [];
const retries: Array<Omit<SeriesPlanRetryJobData, 'kind'>> = [];
let failWith: string | null = null;

const queue: SeriesJobQueue = {
  enqueueSeriesPlanStart: async (p) => {
    attemptedStarts.push(structuredClone(p));
    if (failWith) throw new Error(failWith);
  },
  enqueueSeriesPlanResume: async (_p: Omit<SeriesPlanResumeJobData, 'kind'>) => {
    if (failWith) throw new Error(failWith);
  },
  enqueueSeriesPlanRetry: async (p) => {
    if (failWith) throw new Error(failWith);
    retries.push(structuredClone(p));
  },
};
const bus: EventBus = {
  publishEvent: async (_e: AgentEvent) => {},
  publishControl: async (_m: RunControlMessage) => {},
  subscribeRunEvents: async () => async () => {},
};

beforeAll(async () => {
  t = await createTestDatabase();
  service = new SeriesService({
    seriesRepository: new DrizzleSeriesRepository(t.db),
    channelRepository: new DrizzleChannelRepository(t.db),
    runRepository: new DrizzleRunRepository(t.db),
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

beforeEach(() => {
  attemptedStarts.length = 0;
  retries.length = 0;
  failWith = null;
});

/** The start input of a start payload (design.md → Definitions → Start input). */
function startInputOf(payload: StartPayload): Record<string, unknown> {
  const {
    runId: _runId,
    traceId: _traceId,
    traceparent: _tp,
    tracestate: _ts,
    ...input
  } = payload as StartPayload & { traceparent?: string; tracestate?: string };
  return input;
}

describe('REQ-series-011 Retry after a failed enqueue (Postgres)', () => {
  it('[REQ-series-011.S5] retry after a failed enqueue carries the start input of the failed attempt', async () => {
    const a = await service.createSeries({
      channelId,
      title: 'Hidden Balance Sheets',
      topic: 'Leases',
      episodeCount: 3,
    });
    const b = await service.createSeries({
      channelId,
      title: 'Pension Time Bombs',
      topic: 'Discount rates',
      episodeCount: 2,
    });
    await seedState(t.pool, b.id, 'approved');
    await insertEpisodes(t.pool, b.id, channelId, [{ order: 1, status: 'scripting' }]);

    failWith = 'Redis down';
    expect((await outcome(service.startPlan({ seriesId: a.id }))).ok).toBe(false);
    expect((await outcome(service.reworkPlan({ seriesId: b.id, notes: 'Sharper angle' }))).ok).toBe(
      false,
    );
    expect(attemptedStarts).toHaveLength(2);
    const [startA, startB] = attemptedStarts as [StartPayload, StartPayload];
    for (const s of [a, b]) {
      expect(await seriesRow(t.pool, s.id)).toMatchObject({
        plan_status: 'failed',
        failed_task: 'series.plan.draft',
      });
    }
    expect(startB).toMatchObject({ mode: 'rework', ownerNotes: 'Sharper angle' });

    failWith = null;
    const retryA = await service.retryPlanTask({ seriesId: a.id });
    const retryB = await service.retryPlanTask({ seriesId: b.id });

    expect(retryA.runId).not.toBe(startA.runId);
    expect(retryB.runId).not.toBe(startB.runId);
    expect(retries).toHaveLength(2);
    const [jobA, jobB] = retries as [
      Omit<SeriesPlanRetryJobData, 'kind'>,
      Omit<SeriesPlanRetryJobData, 'kind'>,
    ];
    const inputA = (jobA as Record<string, unknown>).startInput as Record<string, unknown>;
    const inputB = (jobB as Record<string, unknown>).startInput as Record<string, unknown>;
    expect(inputA).toEqual(startInputOf(startA));
    expect(inputA).toMatchObject({
      mode: 'initial',
      title: 'Hidden Balance Sheets',
      topic: 'Leases',
      episodeCount: 3,
    });
    expect(inputB).toEqual(startInputOf(startB));
    expect(inputB).toMatchObject({ mode: 'rework', ownerNotes: 'Sharper angle' });
    for (const input of [inputA, inputB]) {
      expect(input).not.toHaveProperty('kind');
      expect(input).not.toHaveProperty('runId');
      expect(input).not.toHaveProperty('traceId');
    }
  });
});
