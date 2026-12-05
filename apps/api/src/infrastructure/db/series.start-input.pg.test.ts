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
import { createSeriesHarness } from '../../testing/in-memory-series.js';
import { createTestDatabase, outcome, type TestDatabase } from '../../testing/pg-test-db.js';
import { insertEpisodes, seedState, seriesRow } from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

// ROOT-FIX round 3, D2 (specs/changes/series REQ-series-011 M5/N6, REQ-series-017 M6/N4,
// REQ-series-019 M3/N1): the start input is written inside beginPlanRun / beginRetry, in the
// transaction that creates the run, and nothing is ever left drafting without a job. Real service
// and Drizzle repository on the gated Postgres pool, so one statement can be made to fail.

let t: TestDatabase;
let service: SeriesService;
let repo: FlakyReadRepo;
let channelId: string;

type StartPayload = Omit<SeriesPlanStartJobData, 'kind'>;
type RetryPayload = Omit<SeriesPlanRetryJobData, 'kind'>;
const attemptedStarts: StartPayload[] = [];
const enqueuedStarts: StartPayload[] = [];
const retries: RetryPayload[] = [];
let failWith: string | null = null;

const queue: SeriesJobQueue = {
  enqueueSeriesPlanStart: async (p) => {
    attemptedStarts.push(structuredClone(p));
    if (failWith) throw new Error(failWith);
    enqueuedStarts.push(structuredClone(p));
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

/** The repository with one post-commit read that can be made to throw once (REQ-series-017.S14). */
class FlakyReadRepo extends DrizzleSeriesRepository {
  failListEpisodes: string | null = null;
  override async listEpisodes(seriesId: string) {
    if (this.failListEpisodes) {
      const message = this.failListEpisodes;
      this.failListEpisodes = null;
      throw new Error(message);
    }
    return super.listEpisodes(seriesId);
  }
}

beforeAll(async () => {
  t = await createTestDatabase();
  repo = new FlakyReadRepo(t.gatedDb);
  service = new SeriesService({
    seriesRepository: repo,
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

beforeEach(() => {
  attemptedStarts.length = 0;
  enqueuedStarts.length = 0;
  retries.length = 0;
  failWith = null;
  repo.failListEpisodes = null;
  t.gate.disarm();
});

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

async function runsOf(seriesId: string): Promise<Array<{ id: string; status: string }>> {
  const res = await t.pool.query(
    `SELECT id, status FROM runs WHERE prompt = $1 ORDER BY created_at, id`,
    [`series-plan:${seriesId}`],
  );
  return res.rows as Array<{ id: string; status: string }>;
}

async function eventCount(): Promise<number> {
  const res = await t.pool.query(`SELECT count(*)::int AS n FROM run_events`);
  return (res.rows[0] as { n: number }).n;
}

async function runStatus(runId: string): Promise<string | null> {
  const res = await t.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
  return (res.rows[0] as { status: string } | undefined)?.status ?? null;
}

async function lastEventType(runId: string): Promise<string | undefined> {
  const res = await t.pool.query(
    `SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [runId],
  );
  return (res.rows[0] as { type: string } | undefined)?.type;
}

/**
 * Fails the first statement of the next action that writes the start input of a series titled
 * `marker`: an INSERT / UPDATE whose parameters contain the marker, or whose SQL names startInput.
 */
function failStartInputWrite(marker: string) {
  return t.gate.failNext(
    (sql, params) =>
      /^\s*(insert|update)\b/i.test(sql) &&
      (JSON.stringify(params).includes(marker) || /start_?input/i.test(sql)),
    'connection terminated unexpectedly',
  );
}

describe('REQ-series-011 the start input is written in the run-creating transaction (Postgres)', () => {
  it('[REQ-series-011.S8] when the start-input write fails, nothing is created and nothing is drafting', async () => {
    const markerA = `SI-A ${randomUUID()}`;
    const markerB = `SI-B ${randomUUID()}`;
    const markerC = `SI-C ${randomUUID()}`;
    const a = await service.createSeries({
      channelId,
      title: markerA,
      topic: 'Leases',
      episodeCount: 3,
    });
    const b = await service.createSeries({
      channelId,
      title: markerB,
      topic: 'Pensions',
      episodeCount: 2,
    });
    await seedState(t.pool, b.id, 'approved');
    await insertEpisodes(t.pool, b.id, channelId, [{ order: 1, status: 'scripting' }]);
    const c = await service.createSeries({
      channelId,
      title: markerC,
      topic: 'Buybacks',
      episodeCount: 3,
    });
    // ser_c failed by a failed enqueue (a task failure that never ran).
    failWith = 'Redis down';
    expect((await outcome(service.startPlan({ seriesId: c.id }))).ok).toBe(false);
    failWith = null;
    expect(await seriesRow(t.pool, c.id)).toMatchObject({
      plan_status: 'failed',
      failed_task: 'series.plan.draft',
    });

    const actions: Array<[string, string, string, () => Promise<unknown>]> = [
      ['start ser_a', a.id, markerA, () => service.startPlan({ seriesId: a.id })],
      [
        'rework ser_b',
        b.id,
        markerB,
        () => service.reworkPlan({ seriesId: b.id, notes: 'Sharper angle' }),
      ],
      ['retry ser_c', c.id, markerC, () => service.retryPlanTask({ seriesId: c.id })],
    ];
    for (const [name, seriesId, marker, action] of actions) {
      const before = await seriesRow(t.pool, seriesId);
      const runsBefore = await runsOf(seriesId);
      const eventsBefore = await eventCount();
      const startsBefore = enqueuedStarts.length;
      const retriesBefore = retries.length;

      const gate = failStartInputWrite(marker);
      const result = await outcome(action());
      t.gate.disarm();

      expect(gate.fired(), `${name}: the start input is written by a statement of the action`).toBe(
        true,
      );
      expect(result.ok, `${name}: answers an error`).toBe(false);
      expect(await runsOf(seriesId), `${name}: no run row was created`).toEqual(runsBefore);
      expect(await eventCount(), `${name}: no run event was created`).toBe(eventsBefore);
      expect(enqueuedStarts.length - startsBefore + (retries.length - retriesBefore)).toBe(0);
      const after = await seriesRow(t.pool, seriesId);
      expect(after?.plan_status, `${name}: never drafting`).not.toBe('drafting');
      expect(after, `${name}: the series row is exactly as before`).toEqual(before);
    }

    // The database works again: the same actions are decided as if the failed ones never happened.
    const started = await outcome(service.startPlan({ seriesId: a.id }));
    expect(started.ok, 'startPlan on ser_a is accepted').toBe(true);
    expect(startInputOf(enqueuedStarts.at(-1)!)).toMatchObject({ mode: 'initial', title: markerA });
    const retried = await outcome(service.retryPlanTask({ seriesId: c.id }));
    expect(retried.ok, 'retryPlanTask on ser_c is accepted').toBe(true);
    expect((retries.at(-1) as Record<string, unknown>).startInput).toMatchObject({
      mode: 'initial',
      title: markerC,
    });
  });
});

describe('REQ-series-017 nothing is left drafting without a job (Postgres)', () => {
  it('[REQ-series-017.S14] a failure after the commit and before the enqueue never leaves the series drafting', async () => {
    const a = await service.createSeries({ channelId, title: 'After commit A', episodeCount: 3 });
    const b = await service.createSeries({ channelId, title: 'After commit B', episodeCount: 2 });
    await seedState(t.pool, b.id, 'approved');
    const c = await service.createSeries({ channelId, title: 'After commit C', episodeCount: 3 });
    await seedState(t.pool, c.id, 'failed-task');

    const actions: Array<[string, string, () => Promise<unknown>]> = [
      ['start ser_a', a.id, () => service.startPlan({ seriesId: a.id })],
      ['rework ser_b', b.id, () => service.reworkPlan({ seriesId: b.id, notes: 'Sharper' })],
      ['retry ser_c', c.id, () => service.retryPlanTask({ seriesId: c.id })],
    ];
    for (const [name, seriesId, action] of actions) {
      repo.failListEpisodes = 'read timeout';
      await outcome(action());
      repo.failListEpisodes = null;

      const after = await seriesRow(t.pool, seriesId);
      const runId = String(after?.active_run_id);
      const enqueued =
        enqueuedStarts.some((p) => p.runId === runId) || retries.some((p) => p.runId === runId);
      const status = await runStatus(runId);
      if (enqueued) {
        expect(after?.plan_status, `${name}: enqueued, so drafting on the new run`).toBe(
          'drafting',
        );
      } else {
        expect(
          { plan: after?.plan_status, run: status },
          `${name}: nothing enqueued, so the run and the series are failed (never drafting on a queued run without a job)`,
        ).toEqual({ plan: 'failed', run: 'failed' });
        expect(await lastEventType(runId)).toBe('failed');
        expect(String(after?.failed_error)).toMatch(/^Could not queue the job: /);
      }
    }
  });
});

describe('REQ-series-019 both backends store the start input with the run', () => {
  it('[REQ-series-019.S2] both backends store the start input with the run and a retry returns it', async () => {
    // Postgres.
    const p = await service.createSeries({ channelId, title: 'Same', topic: 'T', episodeCount: 3 });
    failWith = 'Redis down';
    expect((await outcome(service.startPlan({ seriesId: p.id }))).ok).toBe(false);
    const failedStart = attemptedStarts.at(-1)!;
    failWith = null;
    await service.retryPlanTask({ seriesId: p.id });
    const pgInput = (retries.at(-1) as Record<string, unknown>).startInput as
      Record<string, unknown> | undefined;
    expect(pgInput, 'Postgres: the retry carries the start input').toEqual(
      startInputOf(failedStart),
    );

    // In-memory double.
    const h = createSeriesHarness();
    h.seedFinanceChannel('ch_mem');
    const m = await h.seriesService.createSeries({
      channelId: 'ch_mem',
      title: 'Same',
      topic: 'T',
      episodeCount: 3,
    });
    h.queue.failWith = 'Redis down';
    expect((await outcome(h.seriesService.startPlan({ seriesId: m.id }))).ok).toBe(false);
    h.queue.failWith = null;
    await h.seriesService.retryPlanTask({ seriesId: m.id });
    const memInput = (h.retryPayloads.at(-1) as Record<string, unknown> | undefined)?.startInput as
      Record<string, unknown> | undefined;
    expect(memInput, 'in-memory: the retry carries the start input').toBeDefined();
    expect(memInput).not.toHaveProperty('runId');
    expect(memInput).not.toHaveProperty('traceId');

    const comparable = (input: Record<string, unknown> | undefined) => ({
      mode: input?.mode,
      title: input?.title,
      topic: input?.topic,
      episodeCount: input?.episodeCount,
      checklist: input?.checklist,
      planBrief: input?.planBrief,
      approver: input?.approver,
      lockedEpisodes: input?.lockedEpisodes,
      maxRounds: input?.maxRounds,
    });
    expect(comparable(memInput)).toEqual(comparable(pgInput));

    for (const [name, repository] of [
      ['Drizzle', new DrizzleSeriesRepository(t.db)],
      ['in-memory', h.repository],
    ] as const) {
      expect(
        (repository as unknown as Record<string, unknown>).saveRunStartInput,
        `${name}: no saveRunStartInput method`,
      ).toBeUndefined();
    }
  });
});
