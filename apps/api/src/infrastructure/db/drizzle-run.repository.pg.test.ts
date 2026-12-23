import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@aio/agent-events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JobsService } from '../../application/jobs.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus } from '../../domain/ports.js';
import { createTestDatabase, type TestDatabase } from '../../testing/pg-test-db.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
}, 60_000);
afterAll(async () => {
  await database?.close();
});

describe('Run event streams', () => {
  it('[REQ-series-010.S6] delivers committed events in order when series or jobs publications arrive backwards', async () => {
    for (const kind of ['series', 'jobs'] as const) {
      const channelId = randomUUID();
      const seriesId = randomUUID();
      const runId = randomUUID();
      await database.pool.query(
        `INSERT INTO channels (id, name, niche) VALUES ($1, 'Test', 'finance')`,
        [channelId],
      );
      await database.pool.query(
        `INSERT INTO runs (id, status, prompt) VALUES ($1, 'running', $2)`,
        [runId, `series-plan:${seriesId}`],
      );
      await database.pool.query(
        `INSERT INTO series (id, channel_id, title, plan_status, active_run_id) VALUES ($1, $2, 'Test', 'drafting', $3)`,
        [seriesId, channelId, runId],
      );
      await database.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', '{}', 'trace')`,
        [runId],
      );
      let publish: (event: AgentEvent) => void = () => {};
      const bus: EventBus = {
        publishEvent: async () => {},
        publishControl: async () => {},
        subscribeRunEvents: async (_run, callback) => {
          publish = callback;
          return async () => {};
        },
      };
      const runs = new DrizzleRunRepository(database.db);
      const series = new SeriesService({
        seriesRepository: new DrizzleSeriesRepository(database.db),
        runRepository: runs,
        eventBus: bus,
      } as never);
      const jobs = new JobsService({ runRepository: runs, eventBus: bus } as never);
      const stream =
        kind === 'series' ? series.streamPlanEvents({ seriesId }) : jobs.streamJobEvents({ runId });
      try {
        expect((await stream.next()).value?.seq).toBe(1);
        await database.pool.query(
          `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 2, 'step', '{"node":"draft"}', 'trace'), ($1, 3, 'cancelled', '{"reason":"superseded"}', 'trace')`,
          [runId],
        );
        await database.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
        const events = await runs.listEventsAfter(runId, 1);
        publish(events[1]!);
        publish(events[0]!);
        expect((await stream.next()).value?.seq).toBe(2);
        expect((await stream.next()).value?.seq).toBe(3);
        expect((await stream.next()).done).toBe(true);
        const replay =
          kind === 'series'
            ? series.streamPlanEvents({ seriesId, afterSeq: 1 })
            : jobs.streamJobEvents({ runId, afterSeq: 1 });
        expect((await replay.next()).value?.seq).toBe(2);
        expect((await replay.next()).value?.seq).toBe(3);
        expect((await replay.next()).done).toBe(true);
      } finally {
        await stream.return(undefined);
      }
    }
  });
});

describe('Run list', () => {
  it('reads the names of every run in one query', async () => {
    const channelId = randomUUID();
    await database.pool.query(
      `INSERT INTO channels (id, name, niche) VALUES ($1, 'Listed channel', 'finance')`,
      [channelId],
    );
    for (const title of ['First', 'Second']) {
      const seriesId = randomUUID();
      await database.pool.query(`INSERT INTO series (id, channel_id, title) VALUES ($1, $2, $3)`, [
        seriesId,
        channelId,
        title,
      ]);
      await database.pool.query(
        `INSERT INTO runs (id, kind, series_id, status, prompt) VALUES ($1, 'series_plan', $2, 'completed', 'p')`,
        [randomUUID(), seriesId],
      );
    }

    const query = vi.spyOn(database.pool, 'query');
    try {
      const runs = await new DrizzleRunRepository(database.db).listAll();
      expect(query).toHaveBeenCalledTimes(1);
      expect(runs.map((run) => run.subject?.seriesTitle)).toEqual(
        expect.arrayContaining(['First', 'Second']),
      );
    } finally {
      query.mockRestore();
    }
  });
});
