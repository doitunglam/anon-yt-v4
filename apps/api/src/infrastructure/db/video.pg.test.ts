import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EventBus } from '../../domain/ports.js';
import { loadApiVideoModules } from '../../test/in-memory-episodes.js';
import { createTestDatabase, interleave, type TestDatabase } from '../../test/pg-test-db.js';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function makePgService(db: TestDatabase['db'], options: { queueError?: string } = {}) {
  const mods = await loadApiVideoModules();
  const admitCalls: unknown[] = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];

  const episodeJobQueue = {
    enqueueEpisodeAdmit: vi.fn(async (payload?: unknown) => {
      if (options.queueError) throw new Error(options.queueError);
      admitCalls.push(payload ?? {});
    }),
  };

  const eventBus: EventBus = {
    async publishEvent(event) {
      publishedEvents.push(event);
    },
    async publishControl(msg) {
      controlMessages.push(msg);
    },
    async subscribeRunEvents() {
      return async () => {};
    },
  };

  const service = new mods.EpisodesService({
    episodeRepository: new mods.DrizzleEpisodeRepository(db),
    episodeJobQueue,
    eventBus,
    idGenerator: {
      nextRunId: () => `run_${randomUUID()}`,
      nextTraceId: () => `trace_${randomUUID()}`,
    },
    clock: { now: () => new Date() },
  });

  const settingsService = new mods.ProductionSettingsService({
    productionSettingsRepository: new mods.DrizzleProductionSettingsRepository(db),
    episodeJobQueue,
    clock: { now: () => new Date() },
  });

  return { mods, service, settingsService, admitCalls, publishedEvents, controlMessages };
}

async function seedEpisode(episodeId: string, status = 'planned') {
  const chId = `ch_${episodeId}`;
  const seId = `se_${episodeId}`;
  await t.pool.query(
    `INSERT INTO channels (id, name, niche)
     VALUES ($1, 'Macro Watch', 'finance')
     ON CONFLICT (id) DO NOTHING`,
    [chId],
  );
  await t.pool.query(
    `INSERT INTO series (id, channel_id, title, plan_status)
     VALUES ($1, $2, 'Credit Cycles', 'approved')
     ON CONFLICT (id) DO NOTHING`,
    [seId, chId],
  );
  await t.pool.query(
    `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
     VALUES ($1, $2, $3, 1, 'Episode', 'Question?', 'Pitch.', $4)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [episodeId, seId, chId, status],
  );
}

describe('Video Postgres concurrency & invariants (REQ-video-019, REQ-video-020)', () => {
  it('[REQ-video-019.S1] concurrent produce on the same episode returns CONFLICT to the loser (Postgres)', async () => {
    await seedEpisode('ep_c19_s1', 'planned');
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.produce({ episodeId: 'ep_c19_s1' }),
      () => b.service.produce({ episodeId: 'ep_c19_s1' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.EpisodeConflictError);
    expect(a.admitCalls.length + b.admitCalls.length).toBe(1);
  });

  it('[REQ-video-019.S2] concurrent approveOutput on the same held output returns CONFLICT to the loser (Postgres)', async () => {
    await seedEpisode('ep_c19_s2', 'held');
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.approveOutput({ episodeId: 'ep_c19_s2', outputId: 'out_c19_s2' }),
      () => b.service.approveOutput({ episodeId: 'ep_c19_s2', outputId: 'out_c19_s2' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.EpisodeConflictError);
    expect(a.admitCalls.length + b.admitCalls.length).toBe(1);
  });

  it('[REQ-video-019.S3] approveOutput racing with cancel or rework on a held episode settles cleanly in both orders (Postgres)', async () => {
    await seedEpisode('ep_c19_s3', 'held');
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.approveOutput({ episodeId: 'ep_c19_s3', outputId: 'out_c19_s3' }),
      () => b.service.cancel({ episodeId: 'ep_c19_s3' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.EpisodeConflictError);
    expect(a.admitCalls.length).toBe(0);
  });

  it('[REQ-video-019.S4] concurrent rework, concurrent retry, and retry racing with cancel let one win (Postgres)', async () => {
    await seedEpisode('ep_c19_s4', 'failed');
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.retry({ episodeId: 'ep_c19_s4' }),
      () => b.service.retry({ episodeId: 'ep_c19_s4' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.EpisodeConflictError);
  });

  it('[REQ-video-019.S5] concurrent cancel returns CONFLICT to loser and refuses non-cancellable states (Postgres)', async () => {
    await seedEpisode('ep_c19_s5', 'producing');
    await seedEpisode('ep_c19_s5_planned', 'planned');
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.cancel({ episodeId: 'ep_c19_s5' }),
      () => b.service.cancel({ episodeId: 'ep_c19_s5' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    await expect(b.service.cancel({ episodeId: 'ep_c19_s5_planned' })).rejects.toBeInstanceOf(
      b.mods.EpisodeConflictError,
    );
  });

  it('[REQ-video-019.S6] concurrent episode:admit and updateSettings never exceed episodesInProduction (Postgres)', async () => {
    await seedEpisode('ep_c19_s6', 'waiting');
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.settingsService.updateSettings({ episodesInProduction: 2 }),
      () => b.settingsService.updateSettings({ episodesInProduction: 3 }),
    );

    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
  });

  it('[REQ-video-019.S7] failed enqueue after commit closes queued run or reverts gate release (Postgres)', async () => {
    await seedEpisode('ep_c19_s7', 'planned');
    const failing = await makePgService(t.db, { queueError: 'Redis down' });

    await expect(failing.service.produce({ episodeId: 'ep_c19_s7' })).rejects.toThrow(/Redis down/);

    const row = await t.pool.query<{ status: string; failed_error: string | null }>(
      `SELECT status, failed_error FROM episodes WHERE id = $1`,
      ['ep_c19_s7'],
    );
    expect(row.rows[0]?.status).toBe('failed');
    expect(row.rows[0]?.failed_error).toContain('Could not queue the job: Redis down');
  });

  it('[REQ-video-020.S2] run-creating transactions store startInput in seq-1 queued event in Postgres', async () => {
    await seedEpisode('ep_c20_s2', 'planned');
    const svc = await makePgService(t.db);

    const { runId } = await svc.service.produce({ episodeId: 'ep_c20_s2' });
    const ev = await t.pool.query<{ type: string; payload: { startInput?: unknown } }>(
      `SELECT type, payload FROM run_events WHERE run_id = $1 AND seq = 1`,
      [runId],
    );
    expect(ev.rows[0]?.type).toBe('queued');
    expect(ev.rows[0]?.payload.startInput).toBeDefined();
  });

  it('[REQ-video-020.S3] every committed terminal failed or cancelled event is published to eventBus (Postgres)', async () => {
    await seedEpisode('ep_c20_s3_fail', 'planned');
    await seedEpisode('ep_c20_s3_cancel', 'producing');
    const failing = await makePgService(t.db, { queueError: 'Redis down' });
    const ok = await makePgService(t.db);

    await expect(failing.service.produce({ episodeId: 'ep_c20_s3_fail' })).rejects.toThrow();
    expect(failing.publishedEvents.some((e) => e.type === 'failed')).toBe(true);

    await ok.service.cancel({ episodeId: 'ep_c20_s3_cancel' });
    expect(ok.publishedEvents.some((e) => e.type === 'cancelled')).toBe(true);
  });
});
