import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus, SeriesJobQueue } from '../../domain/ports.js';
import { createTestDatabase, type TestDatabase } from '../../testing/pg-test-db.js';
import { seedState } from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await database?.close();
});

describe('Series repository transaction outcomes', () => {
  it.each([false, true])(
    '[REQ-series-017.S17] publishes cancellation after a failed rework enqueue (publish failure: %s)',
    async (failCancellationPublish) => {
      const channels = new DrizzleChannelRepository(database.db);
      const series = new DrizzleSeriesRepository(database.db);
      const runs = new DrizzleRunRepository(database.db);
      const ids = { nextId: randomUUID };
      const clock = { now: () => new Date() };
      const channel = await new ChannelsService({
        channelRepository: channels,
        idGenerator: ids,
        clock,
      }).createChannel({
        name: 'Enqueue failure',
        niche: 'finance',
      });
      const published: string[] = [];
      const bus: EventBus = {
        publishEvent: async (event) => {
          published.push(`${event.type}:${event.runId}`);
          if (event.type === 'cancelled' && failCancellationPublish)
            throw new Error('publish unavailable');
        },
        publishControl: async (control) => {
          published.push(`${control.action}:${control.runId}`);
        },
        subscribeRunEvents: async () => async () => {},
      };
      const queue: SeriesJobQueue = {
        enqueueSeriesPlanStart: async () => {
          throw new Error('queue unavailable');
        },
        enqueueSeriesPlanResume: async () => {},
        enqueueSeriesPlanRetry: async () => {},
      };
      const service = new SeriesService({
        seriesRepository: series,
        channelRepository: channels,
        runRepository: runs,
        seriesJobQueue: queue,
        eventBus: bus,
        entityIdGenerator: ids,
        idGenerator: { nextRunId: randomUUID, nextTraceId: randomUUID },
        clock,
      });
      const created = await service.createSeries({ channelId: channel.id, title: 'Series' });
      const previous = await seedState(database.pool, created.id, 'drafting');

      await expect(
        service.reworkPlan({ seriesId: created.id, notes: 'A new angle' }),
      ).rejects.toThrow('queue unavailable');

      const fresh = await service.getSeries({ seriesId: created.id });
      expect(fresh.planStatus).toBe('failed');
      expect((await runs.findById(previous!))?.status).toBe('cancelled');
      expect(published).toContain(`cancelled:${previous}`);
      expect(published).toContain(`cancel:${previous}`);
      expect(published).toContain(`failed:${fresh.activeRunId}`);
    },
  );
});
