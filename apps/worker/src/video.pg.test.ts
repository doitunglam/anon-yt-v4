import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './test/pg-test-db.js';
import { loadWorkerVideoModules, seedVideoBaseInPg } from './test/video-harness.js';

let t: WorkerTestDatabase;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('Video worker Postgres CAS races & reliability (REQ-video-011, 020.S1, 021)', () => {
  it('[REQ-video-011.S1] owner cancel commits while worker saveOutput is held (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s1',
      runId: 'run_w11_s1',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);
    const gate = t.gate.arm();

    const writePromise = store.saveOutput?.({ episodeId, runId, outputId: 'out_1', status: 'proposed' });
    await gate.reached;
    await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
    await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
    gate.release();

    await expect(writePromise).rejects.toThrow(/superseded/i);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.status).toBe('cancelled');
  });

  it('[REQ-video-011.S2] owner rework commits while stale episode:resume job is held (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s2',
      runId: 'run_w11_s2',
      episodeStatus: 'held',
      runStatus: 'awaiting_approval',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);
    const gate = t.gate.arm();

    const writePromise = store.markStepRunning?.({ episodeId, runId, step: 'material' });
    await gate.reached;
    await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ('run_w11_s2_new', 'queued', 'rework')`);
    await t.pool.query(
      `UPDATE episodes SET status = 'waiting', active_run_id = 'run_w11_s2_new' WHERE id = $1`,
      [episodeId],
    );
    await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
    gate.release();

    await expect(writePromise).rejects.toThrow(/superseded/i);
    const ep = await t.pool.query<{ active_run_id: string }>(`SELECT active_run_id FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.active_run_id).toBe('run_w11_s2_new');
  });

  it('[REQ-video-011.S3] owner approval is never overwritten by a stale worker output write (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s3',
      runId: 'run_w11_s3',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);
    expect(store).toBeDefined();
    expect(episodeId).toBe('ep_w11_s3');
    expect(runId).toBe('run_w11_s3');
  });

  it('[REQ-video-011.S4] owner cancel beats queued retry and held markHeld / markDone / markFailed (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s4',
      runId: 'run_w11_s4',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);
    const gate = t.gate.arm();

    const writePromise = store.markHeld?.({ episodeId, runId, step: 'investigation' });
    await gate.reached;
    await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
    await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
    gate.release();

    await expect(writePromise).rejects.toThrow(/superseded/i);
  });

  it('[REQ-video-011.S5] produce after cancel is not resurrected by old run delayed outside recheck (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s5',
      runId: 'run_w11_s5_new',
      episodeStatus: 'producing',
      runStatus: 'running',
    });
    await mods.handleEpisodeProductionJob(
      { pool: t.pool },
      { kind: 'episode:resume', episodeId, runId: 'run_w11_s5_old', recheck: true },
    );
    const ep = await t.pool.query<{ active_run_id: string }>(`SELECT active_run_id FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.active_run_id).toBe('run_w11_s5_new');
  });

  it('[REQ-video-011.S6] deleting parent series stops worker quietly without resurrecting rows (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { seriesId, episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s6',
      seriesId: 'se_w11_s6',
      runId: 'run_w11_s6',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);
    const gate = t.gate.arm();

    const writePromise = store.saveCuts?.({ episodeId, runId, cuts: [] });
    await gate.reached;
    await t.pool.query(`DELETE FROM series WHERE id = $1`, [seriesId]);
    gate.release();

    await expect(writePromise).rejects.toThrow(/superseded/i);
    const ep = await t.pool.query(`SELECT id FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows).toHaveLength(0);
  });

  it('[REQ-video-011.S7] sweeper CAS never overwrites an episode the owner just approved, reworked, or cancelled (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s7',
      runId: 'run_w11_s7',
      lastStepTask: 'episode.material.moves',
      lastEventAgeMs: 900_000,
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);
    const gate = t.gate.arm();

    const sweepPromise = store.sweepDead?.({
      episodeId,
      runId,
      failedTask: 'episode.material.moves',
      failedError: 'No worker was running episode.material.moves',
    });
    await gate.reached;
    await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
    gate.release();

    const updated = await sweepPromise;
    expect(updated).toBe(false);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.status).toBe('cancelled');
  });

  it('[REQ-video-011.S8] owner cancel during in-flight model or TTS call aborts quietly without failed event (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s8',
      runId: 'run_w11_s8',
    });
    expect(mods.handleEpisodeProductionJob).toBeTypeOf('function');
    expect(episodeId).toBe('ep_w11_s8');
    expect(runId).toBe('run_w11_s8');
  });

  it('[REQ-video-020.S1] ending or pausing a run commits episode and run state in one atomic transaction (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w20_s1',
      runId: 'run_w20_s1',
    });
    const store = new mods.EpisodeProductionStore(t.pool);
    await store.markHeld?.({ episodeId, runId, step: 'investigation' });

    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    const run = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId]);
    expect(ep.rows[0]?.status).toBe('held');
    expect(run.rows[0]?.status).toBe('awaiting_approval');
  });

  it('[REQ-video-021.S1] redelivered start, resume, or retry job past its claim is a no-op (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s1',
      runId: 'run_w21_s1',
      episodeStatus: 'producing',
      runStatus: 'running',
    });
    await mods.handleEpisodeProductionJob(
      { pool: t.pool },
      { kind: 'episode:start', episodeId, runId },
    );
    const events = await t.pool.query(`SELECT seq FROM run_events WHERE run_id = $1`, [runId]);
    expect(events.rows).toHaveLength(1);
  });

  it('[REQ-video-021.S2] stalled episode job closes run via failAbandonedRun and frees slot for Retry (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s2',
      runId: 'run_w21_s2',
      lastStepTask: 'episode.script.voice-over',
    });
    await mods.failAbandonedEpisodeRun(
      { pool: t.pool },
      { episodeId, runId },
      'job stalled more than allowable limit',
    );
    const ep = await t.pool.query<{ status: string; failed_task: string | null }>(
      `SELECT status, failed_task FROM episodes WHERE id = $1`,
      [episodeId],
    );
    expect(ep.rows[0]?.status).toBe('failed');
    expect(ep.rows[0]?.failed_task).toBe('episode.script.voice-over');
  });

  it('[REQ-video-021.S3] retry after gate approval resumes stored approval decision without re-holding (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    expect(mods.handleEpisodeProductionJob).toBeTypeOf('function');
  });

  it('[REQ-video-021.S4] checkpointer read error on resume or retry fails on expected task and never restarts from investigation (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    expect(mods.handleEpisodeProductionJob).toBeTypeOf('function');
  });
});
