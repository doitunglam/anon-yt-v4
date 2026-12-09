import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus, SeriesJobQueue } from '../../domain/ports.js';
import { createTestDatabase, interleave, type TestDatabase } from '../../testing/pg-test-db.js';
import { SeriesNotFoundError } from '../../domain/series.js';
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
  it('[REQ-series-001.S7] locks Series field saves against deletion and rejects stale or foreign targets', async () => {
    const ids = { nextId: randomUUID };
    const clock = { now: () => new Date() };
    const channels = new DrizzleChannelRepository(database.db);
    const gatedChannels = new DrizzleChannelRepository(database.gatedDb);
    const series = new DrizzleSeriesRepository(database.db);
    const gatedSeries = new DrizzleSeriesRepository(database.gatedDb);
    const channelService = new ChannelsService({
      channelRepository: channels,
      idGenerator: ids,
      clock,
    });
    const channel = await channelService.createChannel({ name: 'Fields', niche: 'finance' });
    const other = await channelService.createChannel({ name: 'Other', niche: 'finance' });
    const service = new SeriesService({
      seriesRepository: series,
      channelRepository: channels,
      entityIdGenerator: ids,
      clock,
    } as never);
    const deletedFirst = await service.createSeries({
      channelId: channel.id,
      title: 'Deleted first',
    });
    const savedFirst = await service.createSeries({ channelId: channel.id, title: 'Saved first' });
    const save = (repo: DrizzleChannelRepository, channelId: string, entityId: string) =>
      repo.setFieldValues(
        channelId,
        'series',
        entityId,
        { 'core-thesis': 'Saved' },
        clock.now(),
        randomUUID(),
        { actor: 'owner' },
      );

    const deletionWins = await interleave(
      database,
      () => save(gatedChannels, channel.id, deletedFirst.id),
      () => series.delete(deletedFirst.id, clock.now()),
    );
    expect(deletionWins.b.ok).toBe(true);
    expect(deletionWins.a.ok).toBe(false);
    if (!deletionWins.a.ok) expect(deletionWins.a.error).toBeInstanceOf(SeriesNotFoundError);
    await expect(save(channels, channel.id, deletedFirst.id)).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );
    await expect(save(channels, other.id, savedFirst.id)).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );

    const saveWins = await interleave(
      database,
      () => gatedSeries.delete(savedFirst.id, clock.now()),
      () => save(channels, channel.id, savedFirst.id),
    );
    expect(saveWins.a.ok).toBe(true);
    expect(saveWins.b.ok).toBe(true);
    const values = await database.pool.query(
      `SELECT entity_id FROM custom_field_values WHERE entity_id IN ($1, $2)`,
      [deletedFirst.id, savedFirst.id],
    );
    expect(values.rows).toEqual([]);

    // P2-R10: episode-level custom-field saves also lock series -> episode and never survive delete.
    const epDeletedFirstSeries = await service.createSeries({
      channelId: channel.id,
      title: 'Ep Deleted First',
    });
    const epSavedFirstSeries = await service.createSeries({
      channelId: channel.id,
      title: 'Ep Saved First',
    });
    const epDeletedId = randomUUID();
    const epSavedId = randomUUID();
    await database.pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
       VALUES ($1, $2, $3, 1, 'Ep 1', 'Q1?', 'P1', 'planned'),
              ($4, $5, $3, 1, 'Ep 2', 'Q2?', 'P2', 'planned')`,
      [epDeletedId, epDeletedFirstSeries.id, channel.id, epSavedId, epSavedFirstSeries.id],
    );
    const epField = channel.fieldDefinitions.find((d) => d.level === 'episode' && !d.removed)!;
    const epFieldVal = epField.kind === 'lines' ? ['NVDA'] : 'Episode note';
    const saveEpisode = (repo: DrizzleChannelRepository, channelId: string, episodeId: string) =>
      repo.setFieldValues(
        channelId,
        'episode',
        episodeId,
        { [epField.key]: epFieldVal },
        clock.now(),
        randomUUID(),
        { actor: 'owner' },
      );

    const epDeletionWins = await interleave(
      database,
      () => saveEpisode(gatedChannels, channel.id, epDeletedId),
      () => series.delete(epDeletedFirstSeries.id, clock.now()),
    );
    expect(epDeletionWins.b.ok).toBe(true);
    expect(epDeletionWins.a.ok).toBe(false);
    if (!epDeletionWins.a.ok) expect(epDeletionWins.a.error).toBeInstanceOf(SeriesNotFoundError);
    await expect(saveEpisode(channels, channel.id, epDeletedId)).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );
    await expect(saveEpisode(channels, other.id, epSavedId)).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );

    const epSaveWins = await interleave(
      database,
      () => gatedSeries.delete(epSavedFirstSeries.id, clock.now()),
      () => saveEpisode(channels, channel.id, epSavedId),
    );
    expect(epSaveWins.a.ok).toBe(true);
    expect(epSaveWins.b.ok).toBe(true);
    const epValues = await database.pool.query(
      `SELECT entity_id FROM custom_field_values WHERE entity_id IN ($1, $2)`,
      [epDeletedId, epSavedId],
    );
    expect(epValues.rows).toEqual([]);
  });
  it('[REQ-series-017.S17] publishes cancellation after a failed rework enqueue', async () => {
    for (const failCancellationPublish of [false, true]) {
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
    }
  });

  it('[REQ-series-017.S18] isolates post-commit publish failures on rework, retry, and delete', async () => {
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
      name: 'Publish isolation',
      niche: 'finance',
    });
    const published: string[] = [];
    const bus: EventBus = {
      publishEvent: async (event) => {
        published.push(`${event.type}:${event.runId}`);
        if (event.type === 'cancelled' || event.type === 'queued') {
          throw new Error(`bus down on ${event.type}`);
        }
      },
      publishControl: async (control) => {
        published.push(`${control.action}:${control.runId}`);
      },
      subscribeRunEvents: async () => async () => {},
    };
    const queue: SeriesJobQueue = {
      enqueueSeriesPlanStart: async () => {},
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

    // 1. Rework success path: cancelled publish throws, yet cancel control + queued publish still run and rework resolves.
    const forRework = await service.createSeries({ channelId: channel.id, title: 'Rework publish' });
    const prevReworkRun = await seedState(database.pool, forRework.id, 'drafting');
    const reworked = await service.reworkPlan({ seriesId: forRework.id, notes: 'Tighter scope' });
    expect(reworked.runId).not.toBe(prevReworkRun);
    expect(published).toContain(`cancelled:${prevReworkRun}`);
    expect(published).toContain(`cancel:${prevReworkRun}`);
    expect(published).toContain(`queued:${reworked.runId}`);

    // 2. Retry success path: queued publish throws, yet retry resolves.
    const forRetry = await service.createSeries({ channelId: channel.id, title: 'Retry publish' });
    await seedState(database.pool, forRetry.id, 'failed-task');
    const retried = await service.retryPlanTask({ seriesId: forRetry.id });
    expect(retried.failedTask).toBeTruthy();
    expect(published).toContain(`queued:${retried.runId}`);

    // 3. Delete path: cancelled publish throws, yet cancel control still runs and delete resolves.
    const forDelete = await service.createSeries({ channelId: channel.id, title: 'Delete publish' });
    const prevDeleteRun = await seedState(database.pool, forDelete.id, 'drafting');
    const deleted = await service.deleteSeries({ seriesId: forDelete.id });
    expect(deleted).toEqual({ ok: true });
    expect(published).toContain(`cancelled:${prevDeleteRun}`);
    expect(published).toContain(`cancel:${prevDeleteRun}`);
  });
});
