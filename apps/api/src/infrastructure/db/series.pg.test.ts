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
import { ChannelNotFoundError } from '../../domain/channel.js';
import type { EventBus, SeriesJobQueue } from '../../domain/ports.js';
import {
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
} from '../../domain/series.js';
import { createSeriesHarness } from '../../testing/in-memory-series.js';
import {
  createTestDatabase,
  interleave,
  type Outcome,
  type TestDatabase,
} from '../../testing/pg-test-db.js';
import {
  eventTypes,
  insertEpisodes,
  jobCommit,
  JOB_PLAN,
  runsOfSeries,
  runStatus,
  seedState,
  seriesRow,
  type SeedState,
} from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

// Postgres scenario tests of specs/changes/series (docs/spec-standard.md §3). Every race is a
// controlled interleaving (design.md → Definitions → Held at its lock): owner write A runs on the
// gated pool and is held at its first write or locking statement while B commits.

let t: TestDatabase;
let serviceA: SeriesService;
let serviceB: SeriesService;
let channels: ChannelsService;
let channelId: string;

const starts: Array<Omit<SeriesPlanStartJobData, 'kind'>> = [];
const resumes: Array<Omit<SeriesPlanResumeJobData, 'kind'>> = [];
const retries: Array<Omit<SeriesPlanRetryJobData, 'kind'>> = [];
const controls: RunControlMessage[] = [];
const published: AgentEvent[] = [];

const queue: SeriesJobQueue = {
  enqueueSeriesPlanStart: async (p) => void starts.push(structuredClone(p)),
  enqueueSeriesPlanResume: async (p) => void resumes.push(structuredClone(p)),
  enqueueSeriesPlanRetry: async (p) => void retries.push(structuredClone(p)),
};
const bus: EventBus = {
  publishEvent: async (e) => void published.push(structuredClone(e)),
  publishControl: async (m) => void controls.push(structuredClone(m)),
  subscribeRunEvents: async () => async () => {},
};

function serviceOn(db: TestDatabase['db']): SeriesService {
  return new SeriesService({
    seriesRepository: new DrizzleSeriesRepository(db),
    channelRepository: new DrizzleChannelRepository(db),
    runRepository: new DrizzleRunRepository(db),
    seriesJobQueue: queue,
    eventBus: bus,
    entityIdGenerator: { nextId: () => randomUUID() },
    idGenerator: { nextRunId: () => `run_${randomUUID()}`, nextTraceId: () => randomUUID() },
    clock: { now: () => new Date() },
  });
}

beforeAll(async () => {
  t = await createTestDatabase();
  serviceA = serviceOn(t.gatedDb);
  serviceB = serviceOn(t.db);
  channels = new ChannelsService({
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
  starts.length = 0;
  resumes.length = 0;
  retries.length = 0;
  controls.length = 0;
  published.length = 0;
});

async function newSeries(state: SeedState = 'none', title = 'Hidden Balance Sheets') {
  const s = await serviceB.createSeries({ channelId, title, topic: 'Leases', episodeCount: 3 });
  const runId = await seedState(t.pool, s.id, state);
  return { id: s.id, runId };
}

function codeOf(o: Outcome<unknown>): string {
  if (o.ok) return 'ok';
  const e = o.error;
  if (e instanceof SeriesPlanConflictError) return 'CONFLICT';
  if (e instanceof SeriesNotFoundError || e instanceof ChannelNotFoundError) return 'NOT_FOUND';
  if (e instanceof SeriesPlanNotReadyError) return 'BAD_REQUEST';
  return `other: ${(e as Error)?.name}: ${(e as Error)?.message}`;
}

const notTerminal = <R extends { status: string }>(runs: R[]): R[] =>
  runs.filter((r) => !['completed', 'failed', 'cancelled'].includes(r.status));

type Action = 'start' | 'approve' | 'rework' | 'retry';
const STATE_FOR: Record<Action, SeedState> = {
  start: 'none',
  approve: 'proposed',
  rework: 'approved',
  retry: 'failed-task',
};
function act(service: SeriesService, action: Action, seriesId: string): Promise<unknown> {
  switch (action) {
    case 'start':
      return service.startPlan({ seriesId });
    case 'approve':
      return service.approvePlan({ seriesId });
    case 'rework':
      return service.reworkPlan({ seriesId, notes: 'Sharper angle' });
    case 'retry':
      return service.retryPlanTask({ seriesId });
  }
}

describe('REQ-series-001 delete cascade (Postgres)', () => {
  it('[REQ-series-001.S3] deleting a series removes its episodes and value rows', async () => {
    const s = await newSeries('approved');
    const [ep1] = await insertEpisodes(t.pool, s.id, channelId, [
      { order: 1 },
      { order: 2 },
      { order: 3 },
    ]);
    await t.pool.query(
      `INSERT INTO custom_field_values (id, channel_id, entity_level, entity_id, "values")
       VALUES ($1, $2, 'series', $3, '{"a":"1"}'), ($4, $2, 'episode', $5, '{"b":"2"}')`,
      [randomUUID(), channelId, s.id, randomUUID(), ep1],
    );

    expect(await serviceB.deleteSeries({ seriesId: s.id })).toEqual({ ok: true });

    await expect(serviceB.getSeries({ seriesId: s.id })).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );
    const left = await t.pool.query(
      `SELECT (SELECT count(*)::int FROM episodes WHERE series_id = $1) AS eps,
              (SELECT count(*)::int FROM custom_field_values WHERE entity_id = ANY($2)) AS vals`,
      [s.id, [s.id, ep1]],
    );
    expect(left.rows[0]).toEqual({ eps: 0, vals: 0 });
  });
});

describe('REQ-series-008 / REQ-series-011 double submits (Postgres)', () => {
  it('[REQ-series-008.S4] two racing approves resume the run once', async () => {
    const s = await newSeries('proposed');
    const r = await interleave(
      t,
      () => serviceA.approvePlan({ seriesId: s.id }),
      () => serviceB.approvePlan({ seriesId: s.id }),
    );
    expect(codeOf(r.b)).toBe('ok');
    expect(codeOf(r.a)).toBe('CONFLICT');
    expect(resumes).toHaveLength(1);
    expect((await seriesRow(t.pool, s.id))?.plan_status).toBe('drafting');
  });

  it('[REQ-series-011.S4] two racing retries create one run', async () => {
    const s = await newSeries('failed-task');
    const r = await interleave(
      t,
      () => serviceA.retryPlanTask({ seriesId: s.id }),
      () => serviceB.retryPlanTask({ seriesId: s.id }),
    );
    expect(codeOf(r.b)).toBe('ok');
    expect(codeOf(r.a)).toBe('CONFLICT');
    expect(retries).toHaveLength(1);
    expect(await runsOfSeries(t.pool, s.id)).toHaveLength(2);
  });
});

describe('REQ-series-017 owner plan actions decide under the lock (Postgres)', () => {
  it('[REQ-series-017.S1] two racing starts create one run', async () => {
    const s = await newSeries('none');
    const r = await interleave(
      t,
      () => serviceA.startPlan({ seriesId: s.id }),
      () => serviceB.startPlan({ seriesId: s.id }),
    );
    expect(codeOf(r.b)).toBe('ok');
    expect(codeOf(r.a)).toBe('CONFLICT');
    expect(starts).toHaveLength(1);
    const runs = await runsOfSeries(t.pool, s.id);
    expect(runs).toHaveLength(1);
    expect(await eventTypes(t.pool, runs[0]!.id)).toEqual(['queued']);
  });

  for (const b of ['rework', 'retry'] as const) {
    it(`[REQ-series-017.S2] a start held while a ${b} commits is refused`, async () => {
      const s = await newSeries('failed-task');
      const r = await interleave(
        t,
        () => serviceA.startPlan({ seriesId: s.id }),
        () => act(serviceB, b, s.id),
      );
      expect(codeOf(r.b)).toBe('ok');
      expect(codeOf(r.a)).toBe('CONFLICT');
      expect(starts.length + retries.length).toBe(1);
      expect(await runsOfSeries(t.pool, s.id)).toHaveLength(2);
    });
  }

  for (const action of ['start', 'approve', 'rework', 'retry'] as const) {
    it(`[REQ-series-017.S3] ${action} held while delete commits answers NOT_FOUND`, async () => {
      const s = await newSeries(STATE_FOR[action]);
      const before = (await runsOfSeries(t.pool, s.id)).length;
      const r = await interleave(
        t,
        () => act(serviceA, action, s.id),
        () => serviceB.deleteSeries({ seriesId: s.id }),
      );
      expect(codeOf(r.b)).toBe('ok');
      expect(codeOf(r.a)).toBe('NOT_FOUND');
      expect(starts.length + resumes.length + retries.length).toBe(0);
      expect(await runsOfSeries(t.pool, s.id)).toHaveLength(before);
      expect(await seriesRow(t.pool, s.id)).toBeNull();
    });
  }

  it('[REQ-series-017.S4] a start held while an update commits plans the updated title and topic', async () => {
    const s = await newSeries('none');
    await interleave(
      t,
      () => serviceA.startPlan({ seriesId: s.id }),
      () => serviceB.updateSeries({ seriesId: s.id, title: 'Renamed', topic: 'New topic' }),
    );
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ title: 'Renamed', topic: 'New topic' });
  });

  for (const kind of ['draft', 'materialize'] as const) {
    it(`[REQ-series-017.S4] a rework held while the job's ${kind} commits uses the committed plan`, async () => {
      const s = await newSeries(kind === 'draft' ? 'drafting' : 'approving');
      const r = await interleave(
        t,
        () => serviceA.reworkPlan({ seriesId: s.id, notes: 'Again' }),
        () => jobCommit(t.pool, s.id, s.runId!, kind),
      );
      expect(r.b).toEqual({ ok: true, value: 1 });
      expect(codeOf(r.a)).toBe('ok');
      expect(starts).toHaveLength(1);
      expect(starts[0]?.previousPlan).toEqual(JOB_PLAN);
      expect(starts[0]?.lockedEpisodes).toEqual([]);
    });
  }

  it('[REQ-series-017.S5] an approve held while a rework commits is refused', async () => {
    const s = await newSeries('proposed');
    const r = await interleave(
      t,
      () => serviceA.approvePlan({ seriesId: s.id }),
      () => serviceB.reworkPlan({ seriesId: s.id, notes: 'No, again' }),
    );
    expect(codeOf(r.b)).toBe('ok');
    expect(codeOf(r.a)).toBe('CONFLICT');
    expect(resumes).toHaveLength(0);
    expect(await runStatus(t.pool, s.runId!)).toBe('cancelled');
  });

  for (const b of ['start', 'rework'] as const) {
    it(`[REQ-series-017.S6] a retry held while a ${b} commits is refused`, async () => {
      const s = await newSeries('failed-task');
      const r = await interleave(
        t,
        () => serviceA.retryPlanTask({ seriesId: s.id }),
        () => act(serviceB, b, s.id),
      );
      expect(codeOf(r.b)).toBe('ok');
      expect(codeOf(r.a)).toBe('CONFLICT');
      expect(retries).toHaveLength(0);
      expect(await runsOfSeries(t.pool, s.id)).toHaveLength(2);
    });
  }

  for (const [b, state] of [
    ['start', 'failed-task'],
    ['approve', 'proposed'],
    ['rework', 'approved'],
    ['retry', 'failed-task'],
  ] as const) {
    it(`[REQ-series-017.S7] a rework held while a ${b} commits supersedes that run`, async () => {
      const s = await newSeries(state);
      const r = await interleave(
        t,
        () => serviceA.reworkPlan({ seriesId: s.id, notes: 'Mine wins' }),
        () => act(serviceB, b, s.id),
      );
      expect(codeOf(r.b)).toBe('ok');
      expect(codeOf(r.a)).toBe('ok');
      const aRun = (r.a as { ok: true; value: { runId: string } }).value.runId;
      const bRun =
        b === 'approve' ? s.runId! : (r.b as { ok: true; value: { runId: string } }).value.runId;
      expect(await runStatus(t.pool, bRun)).toBe('cancelled');
      expect((await eventTypes(t.pool, bRun)).at(-1)).toBe('cancelled');
      expect((await seriesRow(t.pool, s.id))?.active_run_id).toBe(aRun);
      expect(notTerminal(await runsOfSeries(t.pool, s.id)).map((x) => x.id)).toEqual([aRun]);
    });
  }

  it('[REQ-series-017.S10] two updates of the same series both keep their fields', async () => {
    const s = await newSeries('none', 'A');
    const r = await interleave(
      t,
      () => serviceA.updateSeries({ seriesId: s.id, title: 'From A' }),
      () => serviceB.updateSeries({ seriesId: s.id, topic: 'From B' }),
    );
    expect(codeOf(r.a)).toBe('ok');
    expect(codeOf(r.b)).toBe('ok');
    expect(await seriesRow(t.pool, s.id)).toMatchObject({ title: 'From A', topic: 'From B' });
  });

  for (const kind of ['proposed', 'materialize'] as const) {
    it(`[REQ-series-017.S11] an update held while the job's ${kind} commits keeps the job's state`, async () => {
      const s = await newSeries(kind === 'proposed' ? 'drafting' : 'approving');
      const r = await interleave(
        t,
        () => serviceA.updateSeries({ seriesId: s.id, title: 'Owner title' }),
        () => jobCommit(t.pool, s.id, s.runId!, kind),
      );
      expect(r.b).toEqual({ ok: true, value: 1 });
      expect(codeOf(r.a)).toBe('ok');
      const row = await seriesRow(t.pool, s.id);
      expect(row).toMatchObject({
        title: 'Owner title',
        plan_status: kind === 'proposed' ? 'proposed' : 'approved',
        plan: JOB_PLAN,
        active_run_id: s.runId,
      });
      if (kind === 'materialize') {
        expect((await serviceB.getSeries({ seriesId: s.id })).episodes).toHaveLength(2);
      }
    });
  }

  for (const [b, state] of [
    ['start', 'none'],
    ['approve', 'proposed'],
    ['rework', 'approved'],
    ['retry', 'failed-task'],
  ] as const) {
    it(`[REQ-series-017.S12] a delete held while a ${b} commits cancels that run`, async () => {
      const s = await newSeries(state);
      const r = await interleave(
        t,
        () => serviceA.deleteSeries({ seriesId: s.id }),
        () => act(serviceB, b, s.id),
      );
      expect(codeOf(r.b)).toBe('ok');
      expect(codeOf(r.a)).toBe('ok');
      const bRun =
        b === 'approve' ? s.runId! : (r.b as { ok: true; value: { runId: string } }).value.runId;
      expect(await runStatus(t.pool, bRun)).toBe('cancelled');
      expect((await eventTypes(t.pool, bRun)).at(-1)).toBe('cancelled');
      expect(await seriesRow(t.pool, s.id)).toBeNull();
    });
  }

  for (const a of ['update', 'delete'] as const) {
    it(`[REQ-series-017.S13] ${a} held while a delete commits answers NOT_FOUND`, async () => {
      const s = await newSeries('none');
      const r = await interleave(
        t,
        (): Promise<unknown> =>
          a === 'update'
            ? serviceA.updateSeries({ seriesId: s.id, title: 'Too late' })
            : serviceA.deleteSeries({ seriesId: s.id }),
        () => serviceB.deleteSeries({ seriesId: s.id }),
      );
      expect(codeOf(r.b)).toBe('ok');
      expect(codeOf(r.a)).toBe('NOT_FOUND');
      expect(await seriesRow(t.pool, s.id)).toBeNull();
    });
  }
});

describe('REQ-series-019 one port, same semantics', () => {
  it('[REQ-series-019.S1] the in-memory double and Postgres agree on a plan-action sequence', async () => {
    const h = createSeriesHarness();
    h.seedFinanceChannel('ch_mem');
    const mem = await h.seriesService.createSeries({ channelId: 'ch_mem', title: 'Same' });
    const pg = await newSeries('none', 'Same');

    type Backend = {
      service: SeriesService;
      id: string;
      propose: () => Promise<void>;
      state: () => Promise<{
        status: string | undefined;
        run: string | null | undefined;
        events: string[];
      }>;
    };
    const backends: Record<'memory' | 'postgres', Backend> = {
      memory: {
        service: h.seriesService,
        id: mem.id,
        propose: async () => {
          const s = h.seriesMap.get(mem.id)!;
          h.workerWrite(s.activeRunId!, mem.id, {
            planStatus: 'proposed',
            plan: JOB_PLAN,
            reviewRun: { passed: true, rounds: [] },
          });
          await h.workerEmit(s.activeRunId!, {
            type: 'awaiting_approval',
            prompt: 'Approve',
          } as never);
        },
        state: async () => {
          const s = h.seriesMap.get(mem.id);
          const run = s?.activeRunId ? h.runs.get(s.activeRunId) : undefined;
          return {
            status: s?.planStatus,
            run: run?.status ?? null,
            events: s?.activeRunId
              ? (h.eventsByRun.get(s.activeRunId) ?? []).map((e) => e.type)
              : [],
          };
        },
      },
      postgres: {
        service: serviceB,
        id: pg.id,
        propose: async () => {
          const row = await seriesRow(t.pool, pg.id);
          await jobCommit(t.pool, pg.id, row!.active_run_id as string, 'proposed');
        },
        state: async () => {
          const row = await seriesRow(t.pool, pg.id);
          const runId = (row?.active_run_id as string | null) ?? null;
          return {
            status: row?.plan_status as string | undefined,
            run: runId ? await runStatus(t.pool, runId) : null,
            events: runId ? await eventTypes(t.pool, runId) : [],
          };
        },
      },
    };

    const trace: Record<string, unknown[]> = { memory: [], postgres: [] };
    for (const [name, b] of Object.entries(backends)) {
      const step = async (label: string, fn: () => Promise<unknown>) => {
        let code = 'ok';
        try {
          await fn();
        } catch (e) {
          code = e instanceof SeriesPlanConflictError ? 'CONFLICT' : (e as Error).name;
        }
        const st = await b.state();
        trace[name]!.push([label, code, st.status, st.run, st.events]);
      };
      await step('start', () => b.service.startPlan({ seriesId: b.id }));
      await step('start again', () => b.service.startPlan({ seriesId: b.id }));
      await step('job proposes', b.propose);
      await step('approve', () => b.service.approvePlan({ seriesId: b.id }));
      await step('approve again', () => b.service.approvePlan({ seriesId: b.id }));
      await step('rework', () => b.service.reworkPlan({ seriesId: b.id, notes: 'Again' }));
      await step('retry', () => b.service.retryPlanTask({ seriesId: b.id }));
      await step('delete', () => b.service.deleteSeries({ seriesId: b.id }));
    }

    expect(trace.memory).toEqual(trace.postgres);
    expect('update' in h.repository).toBe(false);
    expect('update' in DrizzleSeriesRepository.prototype).toBe(false);
  });
});
