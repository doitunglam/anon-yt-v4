import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { NewItemDefaultsService } from '../../application/new-item-defaults.service.js';
import { SeriesService } from '../../application/series.service.js';
import { createTestDatabase, type TestDatabase } from '../../testing/pg-test-db.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleNewItemDefaultsRepository } from './drizzle-new-item-defaults.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

let t: TestDatabase;
let defaults: NewItemDefaultsService;
let channels: ChannelsService;
let series: SeriesService;

const unused = async () => {
  throw new Error('not used by creation');
};

beforeAll(async () => {
  t = await createTestDatabase();
  const newItemDefaultsRepository = new DrizzleNewItemDefaultsRepository(t.db);
  const channelRepository = new DrizzleChannelRepository(t.db);
  const entityIdGenerator = { nextId: () => randomUUID() };
  const clock = { now: () => new Date() };
  defaults = new NewItemDefaultsService({ newItemDefaultsRepository, clock });
  channels = new ChannelsService({
    channelRepository,
    newItemDefaultsRepository,
    idGenerator: entityIdGenerator,
    clock,
  });
  series = new SeriesService({
    seriesRepository: new DrizzleSeriesRepository(t.db),
    channelRepository,
    newItemDefaultsRepository,
    runRepository: new DrizzleRunRepository(t.db),
    seriesJobQueue: {
      enqueueSeriesPlanStart: unused,
      enqueueSeriesPlanResume: unused,
      enqueueSeriesPlanRetry: unused,
    },
    eventBus: {
      publishEvent: unused,
      publishControl: unused,
      subscribeRunEvents: unused,
    },
    entityIdGenerator,
    idGenerator: { nextRunId: () => randomUUID(), nextTraceId: () => randomUUID() },
    clock,
  });
});

afterAll(async () => {
  await t?.close();
});

describe('new item defaults', () => {
  it('are English and 5 until saved, and each save keeps the value it did not send', async () => {
    expect(await defaults.getDefaults()).toEqual({ language: 'English', episodesPerSeries: 5 });
    expect(await defaults.updateDefaults({ episodesPerSeries: 8 })).toEqual({
      language: 'English',
      episodesPerSeries: 8,
    });
    await defaults.updateDefaults({ language: 'French' });
    expect(await defaults.getDefaults()).toEqual({ language: 'French', episodesPerSeries: 8 });
  });

  it('fill a new channel and series that name no value, and change nothing that exists', async () => {
    await defaults.updateDefaults({ language: 'English', episodesPerSeries: 5 });
    const before = await channels.createChannel({ name: 'Before', niche: 'custom' });
    const oldSeries = await series.createSeries({ channelId: before.id, title: 'Old' });

    await defaults.updateDefaults({ language: 'German', episodesPerSeries: 12 });

    const after = await channels.createChannel({ name: 'After', niche: 'custom' });
    expect(after.language).toBe('German');
    expect((await series.createSeries({ channelId: after.id, title: 'New' })).episodeCount).toBe(
      12,
    );
    expect((await channels.getChannel({ channelId: before.id })).language).toBe('English');
    expect((await series.getSeries({ seriesId: oldSeries.id })).episodeCount).toBe(5);

    const chosen = await channels.createChannel({
      name: 'Chosen',
      niche: 'custom',
      language: 'Thai',
    });
    expect(chosen.language).toBe('Thai');
    const short = await series.createSeries({
      channelId: chosen.id,
      title: 'Short',
      episodeCount: 2,
    });
    expect(short.episodeCount).toBe(2);
  });

  it('do not turn a repeated create request into a conflict when they changed in between', async () => {
    await defaults.updateDefaults({ language: 'German' });
    const input = { name: 'Retried', niche: 'custom', requestId: randomUUID() } as const;
    const first = await channels.createChannel(input);
    await defaults.updateDefaults({ language: 'Spanish' });
    const repeat = await channels.createChannel(input);
    expect(repeat.id).toBe(first.id);
    expect(repeat.language).toBe('German');
  });
});
