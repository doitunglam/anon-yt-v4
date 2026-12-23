import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { PlaybookService } from '../../application/playbook.service.js';
import { ProductionSettingsService } from '../../application/production-settings.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus, PlaybookJobQueue, SeriesJobQueue } from '../../domain/ports.js';
import { createTestDatabase, outcome, type TestDatabase } from '../../testing/pg-test-db.js';
import { insertEpisodes } from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleEpisodeRepository } from './drizzle-episode.repository.js';
import { DrizzlePlaybookRepository } from './drizzle-playbook.repository.js';
import { DrizzleProductionSettingsRepository } from './drizzle-production-settings.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

let t: TestDatabase;
let settings: ProductionSettingsService;
let series: SeriesService;
let playbook: PlaybookService;
let channelId: string;
let failQueue = false;
const seriesRounds: number[] = [];
const playbookRounds: number[] = [];

function send(rounds: number[], maxRounds: number): void {
  if (failQueue) throw new Error('Redis down');
  rounds.push(maxRounds);
}

const seriesQueue: SeriesJobQueue = {
  enqueueSeriesPlanStart: async (p) => send(seriesRounds, p.maxRounds),
  enqueueSeriesPlanResume: async () => {},
  enqueueSeriesPlanRetry: async (p) => send(seriesRounds, p.startInput!.maxRounds),
};
const playbookQueue: PlaybookJobQueue = {
  enqueuePlaybookMoveStart: async (p) => send(playbookRounds, p.maxRounds),
  enqueuePlaybookMoveResume: async () => {},
  enqueuePlaybookMoveRetry: async (p) =>
    send(playbookRounds, (p.startInput as { maxRounds: number }).maxRounds),
};
const bus: EventBus = {
  publishEvent: async () => {},
  publishControl: async () => {},
  subscribeRunEvents: async () => async () => {},
};
const clock = { now: () => new Date() };
const ids = { nextRunId: () => `run_${randomUUID()}`, nextTraceId: () => randomUUID() };

beforeAll(async () => {
  t = await createTestDatabase();
  const productionSettingsRepository = new DrizzleProductionSettingsRepository(t.db);
  const channelRepository = new DrizzleChannelRepository(t.db);
  const runRepository = new DrizzleRunRepository(t.db);
  const entityIdGenerator = { nextId: () => randomUUID() };
  settings = new ProductionSettingsService({
    productionSettingsRepository,
    episodeJobQueue: { enqueueEpisodeAdmit: async () => {} },
    clock,
  });
  series = new SeriesService({
    seriesRepository: new DrizzleSeriesRepository(t.db),
    channelRepository,
    runRepository,
    seriesJobQueue: seriesQueue,
    eventBus: bus,
    entityIdGenerator,
    idGenerator: ids,
    clock,
  });
  playbook = new PlaybookService({
    playbookRepository: new DrizzlePlaybookRepository(t.db),
    productionSettingsRepository,
    runRepository,
    playbookJobQueue: playbookQueue,
    eventBus: bus,
    entityIdGenerator,
    idGenerator: ids,
    clock,
  });
  const channels = new ChannelsService({
    channelRepository,
    idGenerator: entityIdGenerator,
    clock,
  });
  channelId = (await channels.createChannel({ name: 'Anon Analyst', niche: 'finance' })).id;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(() => {
  failQueue = false;
  seriesRounds.length = 0;
  playbookRounds.length = 0;
});

async function createSeries(): Promise<string> {
  const created = await series.createSeries({
    channelId,
    title: `Credit Cycles ${randomUUID()}`,
    topic: 'Debt',
    episodeCount: 3,
  });
  return created.id;
}

async function storedRounds(runId: string): Promise<number> {
  const res = await t.pool.query(
    `SELECT payload->'startInput'->>'maxRounds' AS n FROM run_events WHERE run_id = $1 AND seq = 1`,
    [runId],
  );
  return Number((res.rows[0] as { n: string }).n);
}

const moveInput = () => ({
  key: `move-${randomUUID().slice(0, 8)}`,
  name: 'Number Lands',
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude' as const],
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [
    { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.5 },
  ],
  startBuild: true,
});

describe('production settings review rounds (Postgres)', () => {
  it('[REQ-video-ui-009.S4] starts at 3, keeps unsent values and refuses values outside 1..5', async () => {
    expect(await settings.getSettings()).toEqual({
      episodesInProduction: 1,
      seriesPlanReviewRounds: 3,
      playbookMoveReviewRounds: 3,
      episodeReviewRounds: 3,
    });

    await settings.updateSettings({ episodeReviewRounds: 5 });
    expect(await settings.updateSettings({ episodesInProduction: 2 })).toEqual({
      episodesInProduction: 2,
      seriesPlanReviewRounds: 3,
      playbookMoveReviewRounds: 3,
      episodeReviewRounds: 5,
    });

    for (const key of [
      'seriesPlanReviewRounds',
      'playbookMoveReviewRounds',
      'episodeReviewRounds',
    ] as const) {
      for (const value of [0, 6, 2.5]) {
        expect((await outcome(settings.updateSettings({ [key]: value }))).ok).toBe(false);
      }
    }
    expect((await outcome(settings.updateSettings({}))).ok).toBe(false);
  });

  it('[REQ-video-ui-009.S5] a series plan run takes the saved number and a retry keeps it', async () => {
    await settings.updateSettings({ seriesPlanReviewRounds: 5 });
    const seriesId = await createSeries();
    failQueue = true;
    expect((await outcome(series.startPlan({ seriesId }))).ok).toBe(false);
    failQueue = false;
    await settings.updateSettings({ seriesPlanReviewRounds: 1 });

    await series.retryPlanTask({ seriesId });
    await series.startPlan({ seriesId: await createSeries() });

    expect(seriesRounds).toEqual([5, 1]);
  });

  it('[REQ-video-ui-009.S5] a playbook move run takes the saved number and a retry keeps it', async () => {
    await settings.updateSettings({ playbookMoveReviewRounds: 4 });
    const failed = moveInput();
    failQueue = true;
    expect((await outcome(playbook.createMove(failed))).ok).toBe(false);
    failQueue = false;
    await settings.updateSettings({ playbookMoveReviewRounds: 2 });
    const version = await t.pool.query(
      `SELECT v.id FROM playbook_move_versions v JOIN playbook_moves m ON m.id = v.move_id WHERE m.key = $1`,
      [failed.key],
    );

    await playbook.retryMoveBuild({ versionId: (version.rows[0] as { id: string }).id });
    await playbook.createMove(moveInput());

    expect(playbookRounds).toEqual([4, 2]);
  });

  it('[REQ-video-ui-009.S5] an episode run takes the saved number, keeps it in progress and on retry', async () => {
    const episodes = new DrizzleEpisodeRepository(t.db);
    const seriesId = await createSeries();
    await t.pool.query(`UPDATE series SET plan_status = 'approved' WHERE id = $1`, [seriesId]);
    const [first, second] = await insertEpisodes(t.pool, seriesId, channelId, [
      { order: 1 },
      { order: 2 },
    ]);
    const next = () => ({ runId: ids.nextRunId(), traceId: ids.nextTraceId() });

    await settings.updateSettings({ episodeReviewRounds: 2 });
    const running = await episodes.beginProduce(first!, next(), clock.now());
    await settings.updateSettings({ episodeReviewRounds: 4 });
    const later = await episodes.beginProduce(second!, next(), clock.now());

    expect(await storedRounds(running.runId)).toBe(2);
    expect(await storedRounds(later.runId)).toBe(4);

    await t.pool.query(
      `UPDATE episodes SET status = 'failed', failed_task = 'episode.script.voice-over' WHERE id = $1`,
      [first],
    );
    const retry = await episodes.beginRetry(first!, next(), clock.now());
    expect(await storedRounds(retry.runId)).toBe(2);
  });
});
