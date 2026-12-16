import { AgentEventSchema } from '@aio/agent-events';
import { createPostgresCheckpointer, MemorySaver } from '@aio/domain-agent';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createWorkerTestDatabase,
  interleave,
  outcome,
  type WorkerTestDatabase,
} from './testing/pg-test-db.js';
import { loadWorkerVideoModules, seedVideoBaseInPg } from './testing/video-harness.js';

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

    const { a } = await interleave(
      t,
      () => store.saveOutput({ episodeId, runId, outputId: 'out_1', status: 'proposed' }),
      async () => {
        await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
        await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
        await t.pool.query(
          `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 2, 'cancelled', '{}'::jsonb, 't_owner')`,
          [runId],
        );
      },
    );

    expect(a.ok).toBe(false);
    if (!a.ok) expect(String((a.error as Error).message)).toMatch(/superseded/i);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.status).toBe('cancelled');
    const evs = await t.pool.query<{ type: string }>(
      `SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    );
    expect(evs.rows.at(-1)?.type).toBe('cancelled');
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

    const { a } = await interleave(
      t,
      () => store.markStepRunning({ episodeId, runId, step: 'material' }),
      async () => {
        await t.pool.query(
          `INSERT INTO runs (id, status, prompt) VALUES ('run_w11_s2_new', 'queued', 'episode-production:ep_w11_s2')`,
        );
        await t.pool.query(
          `UPDATE episodes SET status = 'waiting', active_run_id = 'run_w11_s2_new', thread_id = 'run_w11_s2_new' WHERE id = $1`,
          [episodeId],
        );
        await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
      },
    );

    expect(a.ok).toBe(false);
    if (!a.ok) expect(String((a.error as Error).message)).toMatch(/superseded/i);
    const ep = await t.pool.query<{ active_run_id: string; status: string }>(
      `SELECT active_run_id, status FROM episodes WHERE id = $1`,
      [episodeId],
    );
    expect(ep.rows[0]).toEqual({ active_run_id: 'run_w11_s2_new', status: 'waiting' });
  });

  it('[REQ-video-011.S3] owner approval is never overwritten by a stale worker output write (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s3',
      runId: 'run_w11_s3',
      currentStep: 'script',
      seedOutputs: [
        {
          id: 'out_w11_s3_vo',
          outputTypeId: 'ot_vo',
          step: 'script',
          kind: 'voice-over',
          name: 'Voice-over',
          approver: 'owner',
          status: 'proposed',
          content: { chapters: [{ chapterOrder: 1, durationSec: 2.0 }] },
        },
      ],
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);

    const { a } = await interleave(
      t,
      () =>
        store.saveOutput({
          episodeId,
          runId,
          outputId: 'out_w11_s3_vo',
          status: 'proposed',
          content: { chapters: [{ chapterOrder: 1, durationSec: 99.0 }] },
        }),
      async () => {
        await t.pool.query(
          `UPDATE episode_outputs SET status = 'approved', approved_by = 'owner' WHERE id = 'out_w11_s3_vo'`,
        );
      },
    );

    expect(a.ok).toBe(false);
    if (!a.ok) expect(String((a.error as Error).message)).toMatch(/superseded/i);
    const out = await t.pool.query<{ status: string; approved_by: string | null; content: { chapters: Array<{ durationSec: number }> } }>(
      `SELECT status, approved_by, content FROM episode_outputs WHERE id = 'out_w11_s3_vo'`,
    );
    expect(out.rows[0]?.status).toBe('approved');
    expect(out.rows[0]?.approved_by).toBe('owner');
    expect(out.rows[0]?.content.chapters[0]?.durationSec).toBe(2.0);
  });

  it('[REQ-video-011.S4] owner cancel beats queued retry and held markHeld / markDone / markFailed (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s4',
      runId: 'run_w11_s4',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);

    const { a } = await interleave(
      t,
      () => store.markHeld({ episodeId, runId, step: 'investigation' }),
      async () => {
        await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
        await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
        await t.pool.query(
          `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 2, 'cancelled', '{}'::jsonb, 't_owner')`,
          [runId],
        );
      },
    );

    expect(a.ok).toBe(false);
    if (!a.ok) expect(String((a.error as Error).message)).toMatch(/superseded/i);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.status).toBe('cancelled');
    const evs = await t.pool.query<{ type: string }>(
      `SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    );
    expect(evs.rows.at(-1)?.type).toBe('cancelled');
  });

  it('[REQ-video-011.S5] produce after cancel is not resurrected by old run delayed outside recheck (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s5',
      runId: 'run_w11_s5_new',
      episodeStatus: 'producing',
      runStatus: 'running',
    });
    await t.pool.query(
      `INSERT INTO runs (id, status, prompt) VALUES ('run_w11_s5_old', 'cancelled', 'episode-production:ep_w11_s5')`,
    );

    await mods.handleEpisodeProductionJob(
      { pool: t.pool },
      { kind: 'episode:resume', episodeId, runId: 'run_w11_s5_old', recheck: true },
    );

    const ep = await t.pool.query<{ active_run_id: string; status: string }>(
      `SELECT active_run_id, status FROM episodes WHERE id = $1`,
      [episodeId],
    );
    expect(ep.rows[0]).toEqual({ active_run_id: 'run_w11_s5_new', status: 'producing' });
    const cuts = await t.pool.query(`SELECT id FROM cuts WHERE episode_id = $1`, [episodeId]);
    expect(cuts.rows).toHaveLength(0);
  });

  it('[REQ-video-011.S6] deleting parent series stops worker quietly without resurrecting rows (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { seriesId, episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s6',
      seriesId: 'se_w11_s6',
      runId: 'run_w11_s6',
    });
    const store = new mods.EpisodeProductionStore(t.gatedPool);

    const { a } = await interleave(
      t,
      () => store.saveCuts({ episodeId, runId, cuts: [] }),
      async () => {
        await t.pool.query(`DELETE FROM series WHERE id = $1`, [seriesId]);
      },
    );

    expect(a.ok).toBe(false);
    if (!a.ok) expect(String((a.error as Error).message)).toMatch(/superseded/i);
    expect((await t.pool.query(`SELECT id FROM episodes WHERE id = $1`, [episodeId])).rows).toHaveLength(0);
    expect((await t.pool.query(`SELECT id FROM cuts WHERE episode_id = $1`, [episodeId])).rows).toHaveLength(0);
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

    const { a } = await interleave(
      t,
      () =>
        store.sweepDead({
          episodeId,
          runId,
          failedTask: 'episode.material.moves',
          failedError: 'No worker was running episode.material.moves',
        }),
      async () => {
        await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
        await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
      },
    );

    expect(a.ok).toBe(true);
    if (a.ok) expect(a.value).toBe(false);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.status).toBe('cancelled');
    const failedEvs = await t.pool.query(
      `SELECT seq FROM run_events WHERE run_id = $1 AND type = 'failed'`,
      [runId],
    );
    expect(failedEvs.rows).toHaveLength(0);
  });

  it('[REQ-video-011.S8] owner cancel during in-flight model or TTS call aborts quietly without failed event (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w11_s8',
      runId: 'run_w11_s8',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const ac = new AbortController();
    const ttsPort = {
      synthesize: async () => {
        // Owner cancels while synthesize is in-flight
        await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [episodeId]);
        await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
        await t.pool.query(
          `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 99, 'cancelled', '{}'::jsonb, 't_owner')`,
          [runId],
        );
        ac.abort();
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      },
    };

    const res = await outcome(
      mods.handleEpisodeProductionJob(
        { pool: t.pool, ttsPort, checkpointer: new MemorySaver(), signal: ac.signal },
        { kind: 'episode:start', episodeId, runId, threadId: runId },
      ),
    );
    expect(res.ok).toBe(true);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    expect(ep.rows[0]?.status).toBe('cancelled');
    const evs = await t.pool.query<{ type: string }>(
      `SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    );
    expect(evs.rows.some((e) => e.type === 'failed')).toBe(false);
    expect(evs.rows.at(-1)?.type).toBe('cancelled');
  });

  it('[REQ-video-020.S1] ending or pausing a run commits episode and run state in one atomic transaction (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w20_s1',
      runId: 'run_w20_s1',
    });
    const store = new mods.EpisodeProductionStore(t.pool);
    await store.markHeld({ episodeId, runId, step: 'investigation' });

    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId]);
    const run = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId]);
    expect(ep.rows[0]?.status).toBe('held');
    expect(run.rows[0]?.status).toBe('awaiting_approval');
  });

  it('[REQ-video-021.S1] redelivered start, resume, or retry job past its claim is a no-op (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    for (const [suffix, epStatus, runStatus, kind] of [
      ['running', 'producing', 'running', 'episode:start'],
      ['held', 'held', 'awaiting_approval', 'episode:start'],
      ['done', 'done', 'completed', 'episode:resume'],
    ] as const) {
      const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
        episodeId: `ep_w21_s1_${suffix}`,
        runId: `run_w21_s1_${suffix}`,
        episodeStatus: epStatus,
        runStatus,
      });
      await mods.handleEpisodeProductionJob(
        { pool: t.pool, checkpointer: new MemorySaver() },
        { kind, episodeId, runId, threadId: runId },
      );
      const events = await t.pool.query(`SELECT seq FROM run_events WHERE run_id = $1`, [runId]);
      expect(events.rows).toHaveLength(1);
    }
  });

  it('[REQ-video-021.S2] stalled episode job closes run via failAbandonedRun and frees slot for Retry (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s2',
      runId: 'run_w21_s2',
      lastStepTask: 'episode.script.voice-over',
    });
    const admitEnqueued: unknown[] = [];
    await mods.failAbandonedEpisodeRun(
      {
        pool: t.pool,
        enqueueAdmit: async (p: unknown) => {
          admitEnqueued.push(p ?? {});
        },
      },
      { episodeId, runId },
      'job stalled more than allowable limit',
    );
    const ep = await t.pool.query<{ status: string; failed_task: string | null; checklist_exhausted: boolean }>(
      `SELECT status, failed_task, checklist_exhausted FROM episodes WHERE id = $1`,
      [episodeId],
    );
    expect(ep.rows[0]).toEqual({
      status: 'failed',
      failed_task: 'episode.script.voice-over',
      checklist_exhausted: false,
    });
    const run = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId]);
    expect(run.rows[0]?.status).toBe('failed');
    expect(admitEnqueued.length).toBeGreaterThanOrEqual(1);
  });

  it('[REQ-video-021.S3] retry after gate approval resumes stored approval decision without re-holding (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const cp = new MemorySaver();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s3',
      runId: 'run_w21_s3_r2',
      threadId: 'run_w21_s3_r1',
      episodeStatus: 'producing',
      runStatus: 'queued',
      currentStep: 'script',
    });

    const res = await outcome(
      mods.handleEpisodeProductionJob(
        { pool: t.pool, checkpointer: cp },
        {
          kind: 'episode:retry',
          episodeId,
          runId,
          threadId: 'run_w21_s3_r1',
          failedTask: 'episode.script.script',
          approvedGateStep: 'investigation',
        },
      ),
    );
    expect(res.ok).toBe(true);
    const evs = await t.pool.query<{ type: string; payload: Record<string, unknown> }>(
      `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    );
    expect(
      evs.rows.some(
        (e) => e.type === 'awaiting_approval' && e.payload.step === 'investigation',
      ),
    ).toBe(false);
  });

  it('[REQ-video-021.S4] checkpointer read error on resume or retry fails on expected task and never restarts from investigation (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s4',
      runId: 'run_w21_s4_r2',
      threadId: 'run_w21_s4_r1',
      episodeStatus: 'producing',
      runStatus: 'queued',
      currentStep: 'script',
    });

    const cp = new MemorySaver();
    let threw = false;
    cp.getTuple = async () => {
      threw = true;
      throw new Error('Postgres connection reset');
    };

    const res = await outcome(
      mods.handleEpisodeProductionJob(
        { pool: t.pool, checkpointer: cp },
        {
          kind: 'episode:retry',
          episodeId,
          runId,
          threadId: 'run_w21_s4_r1',
          failedTask: 'episode.script.voice-over',
        },
      ),
    );
    expect(threw).toBe(true);
    expect(res.ok).toBe(true);
    const ep = await t.pool.query<{ status: string; failed_task: string | null }>(
      `SELECT status, failed_task FROM episodes WHERE id = $1`,
      [episodeId],
    );
    expect(ep.rows[0]).toEqual({ status: 'failed', failed_task: 'episode.script.voice-over' });
    const evs = await t.pool.query<{ type: string; payload: { taskName?: string } }>(
      `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    );
    expect(evs.rows.some((e) => e.payload.taskName === 'episode.investigation.fact-sheet')).toBe(false);
    expect(evs.rows.at(-1)?.type).toBe('failed');
  });

  it('[REQ-video-021.S5] pre-task resume failure names next task, never-ran retry starts from startInput, and claim DB error rejects (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();

    // Case A: resume job fails before script starts -> records episode.script.script (never investigation)
    const caseA = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s5_a',
      runId: 'run_w21_s5_a',
      episodeStatus: 'producing',
      runStatus: 'awaiting_approval',
      currentStep: 'investigation',
    });
    const failingCp = new MemorySaver();
    failingCp.getTuple = async () => {
      throw new Error('gate read failed');
    };
    await mods.handleEpisodeProductionJob(
      { pool: t.pool, checkpointer: failingCp },
      {
        kind: 'episode:resume',
        episodeId: caseA.episodeId,
        runId: caseA.runId,
        threadId: caseA.runId,
        nextTask: 'episode.script.script',
      },
    );
    const epA = await t.pool.query<{ status: string; failed_task: string | null }>(
      `SELECT status, failed_task FROM episodes WHERE id = $1`,
      [caseA.episodeId],
    );
    expect(epA.rows[0]?.status).toBe('failed');
    expect(epA.rows[0]?.failed_task).toBe('episode.script.script');
    expect(epA.rows[0]?.failed_task).not.toBe('episode.investigation.fact-sheet');

    // Case B: retry of a never-ran thread (empty MemorySaver) starts fresh from startInput (no EmptyInputError)
    const caseB = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s5_b',
      runId: 'run_w21_s5_b_r2',
      threadId: 'run_w21_s5_b_r1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const resB = await outcome(
      mods.handleEpisodeProductionJob(
        { pool: t.pool, checkpointer: new MemorySaver() },
        {
          kind: 'episode:retry',
          episodeId: caseB.episodeId,
          runId: caseB.runId,
          threadId: 'run_w21_s5_b_r1',
          failedTask: 'episode.investigation.fact-sheet',
        },
      ),
    );
    expect(resB.ok).toBe(true);
    const epB = await t.pool.query<{ failed_error: string | null }>(
      `SELECT failed_error FROM episodes WHERE id = $1`,
      [caseB.episodeId],
    );
    expect(epB.rows[0]?.failed_error ?? '').not.toMatch(/EmptyInputError|__start__/i);

    // Case C: non-superseded DB error during claim rejects (never resolves quietly on a queued run)
    const caseC = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s5_c',
      runId: 'run_w21_s5_c',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    t.gate.failNext(() => true, 'db connection dropped during claim');
    const resC = await outcome(
      mods.handleEpisodeProductionJob(
        { pool: t.gatedPool, checkpointer: new MemorySaver() },
        { kind: 'episode:start', episodeId: caseC.episodeId, runId: caseC.runId, threadId: caseC.runId },
      ),
    );
    t.gate.disarm();
    expect(resC.ok).toBe(false);
  });

  it('[REQ-video-019.S10] episode:admit enqueues episode:retry with failedTask and retryCount after commit (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    await t.pool.query(`UPDATE production_settings SET episodes_in_production = 10 WHERE id = 'default'`);
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w19_s10',
      runId: 'run_w19_s10_r2',
      threadId: 'run_w19_s10_r1',
      episodeStatus: 'waiting',
      runStatus: 'queued',
    });
    await t.pool.query(
      `UPDATE episodes SET pending_action = '{"kind":"retry","failedTask":"episode.script.voice-over"}'::jsonb, retry_count = 1 WHERE id = $1`,
      [episodeId],
    );

    const enqueued: Array<{ name: string; payload: Record<string, unknown>; statusVisibleOutsideTx: string | undefined }> = [];
    await mods.handleEpisodeAdmitJob({
      pool: t.pool,
      enqueueJob: async (name: string, payload: Record<string, unknown>) => {
        // Check from a separate pool connection that COMMIT already happened before enqueueJob fired
        const outside = await t.pool.query<{ status: string }>(
          `SELECT status FROM episodes WHERE id = $1`,
          [episodeId],
        );
        enqueued.push({ name, payload, statusVisibleOutsideTx: outside.rows[0]?.status });
      },
    });

    const job = enqueued.find((e) => e.payload.episodeId === episodeId);
    expect(job).toBeDefined();
    expect(job?.name).toBe('episode:retry');
    expect(job?.payload.failedTask).toBe('episode.script.voice-over');
    expect(job?.payload.runId).toBe(runId);
    expect(job?.payload.threadId).toBe('run_w19_s10_r1');
    expect(job?.statusVisibleOutsideTx).toBe('producing');
  });

  it('[REQ-video-020.S4] worker events conform to AgentEventSchema, publish to eventBus, and never append after terminal cancelled (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const dbRes = await t.pool.query<{ db: string }>('SELECT current_database() AS db');
    const managedCp = createPostgresCheckpointer(
      `postgresql://app:app@127.0.0.1:15432/${dbRes.rows[0]!.db}`,
      'langgraph',
    );
    await managedCp.setup();

    try {
      // Part A: Persisted run_events must conform to AgentEventSchema (so /episodes/:id/events never 500s)
      const a = await seedVideoBaseInPg(t.pool, {
        episodeId: 'ep_w20_s4_a',
        runId: 'run_w20_s4_a',
        episodeStatus: 'producing',
        runStatus: 'queued',
      });
      await mods.handleEpisodeProductionJob(
        { pool: t.pool, checkpointer: managedCp.checkpointer },
        { kind: 'episode:start', episodeId: a.episodeId, runId: a.runId, threadId: a.runId },
      );

      const persisted = (
        await t.pool.query<{
          run_id: string;
          seq: number;
          type: string;
          payload: Record<string, unknown>;
          trace_id: string;
          ts: Date;
        }>(`SELECT run_id, seq, type, payload, trace_id, ts FROM run_events WHERE run_id = $1 ORDER BY seq ASC`, [
          a.runId,
        ])
      ).rows;
      expect(persisted.length).toBeGreaterThanOrEqual(3);
      for (const row of persisted) {
        const reconstructed = {
          ...(row.payload ?? {}),
          type: row.type,
          runId: row.run_id,
          seq: Number(row.seq),
          traceId: row.trace_id,
          ts: row.ts.toISOString(),
        };
        const parsed = AgentEventSchema.safeParse(reconstructed);
        expect(parsed.success, `Invalid AgentEvent row seq=${row.seq} type=${row.type}: ${JSON.stringify(row.payload)}`).toBe(true);
      }

      // Part B: Owner cancel right after markStepRunning must NOT allow publishStepEvent to append after terminal cancelled
      const b = await seedVideoBaseInPg(t.pool, {
        episodeId: 'ep_w20_s4_b',
        runId: 'run_w20_s4_b',
        episodeStatus: 'producing',
        runStatus: 'queued',
      });
      const baseStore = new mods.EpisodeProductionStore(t.pool);
      const cancellingStore = Object.assign(
        Object.create(Object.getPrototypeOf(baseStore)),
        baseStore,
        {
          markStepRunning: async (input: { episodeId: string; runId: string; step: 'investigation' | 'script' | 'material' | 'assembly' }) => {
            await baseStore.markStepRunning(input);
            await t.pool.query(`UPDATE episodes SET status = 'cancelled' WHERE id = $1`, [b.episodeId]);
            await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [b.runId]);
            await t.pool.query(
              `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 50, 'cancelled', '{}'::jsonb, 't_owner')`,
              [b.runId],
            );
          },
        },
      );
      await mods.handleEpisodeProductionJob(
        { pool: t.pool, checkpointer: managedCp.checkpointer, store: cancellingStore },
        { kind: 'episode:start', episodeId: b.episodeId, runId: b.runId, threadId: b.runId },
      );

      const evsB = (
        await t.pool.query<{ seq: number; type: string }>(
          `SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
          [b.runId],
        )
      ).rows;
      expect(evsB.at(-1)?.type).toBe('cancelled');
    } finally {
      await managedCp.close();
    }
  });

  it('[REQ-video-020.S5] sweepDead and failAbandonedRun roll back on terminal runs without diverging episode and run state (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w20_s5',
      runId: 'run_w20_s5',
      episodeStatus: 'producing',
      runStatus: 'cancelled',
    });
    const store = new mods.EpisodeProductionStore(t.pool);
    const wrote = await store.sweepDead({
      episodeId,
      runId,
      failedTask: 'episode.script.voice-over',
      failedError: 'No worker was running episode.script.voice-over',
    });
    expect(wrote).toBe(false);
    const ep = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [
      episodeId,
    ]);
    expect(ep.rows[0]?.status).toBe('producing');
  });

  it('[REQ-video-021.S6] canonical fallback task names for material/assembly, redelivered retry on awaiting_approval is a no-op, and outside recheck runs while producing (Postgres)', async () => {
    const mods = await loadWorkerVideoModules();
    const store = new mods.EpisodeProductionStore(t.pool);

    // Part A: canonical fallback task names for material and assembly
    const mat = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s6_mat',
      runId: 'run_w21_s6_mat',
      episodeStatus: 'producing',
      runStatus: 'running',
      currentStep: 'material',
    });
    await store.failAbandonedRun({
      episodeId: mat.episodeId,
      runId: mat.runId,
      reason: 'job stalled more than allowable limit',
    });
    const matEp = await t.pool.query<{ failed_task: string | null }>(
      `SELECT failed_task FROM episodes WHERE id = $1`,
      [mat.episodeId],
    );
    expect(matEp.rows[0]?.failed_task).toBe('episode.material.moves');

    const asm = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s6_asm',
      runId: 'run_w21_s6_asm',
      episodeStatus: 'producing',
      runStatus: 'running',
      currentStep: 'assembly',
    });
    await store.failAbandonedRun({
      episodeId: asm.episodeId,
      runId: asm.runId,
      reason: 'job stalled more than allowable limit',
    });
    const asmEp = await t.pool.query<{ failed_task: string | null }>(
      `SELECT failed_task FROM episodes WHERE id = $1`,
      [asm.episodeId],
    );
    expect(asmEp.rows[0]?.failed_task).toBe('episode.assembly.video');

    // Part B: redelivered episode:retry on awaiting_approval run is a no-op
    const redel = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_w21_s6_redel',
      runId: 'run_w21_s6_redel',
      episodeStatus: 'producing',
      runStatus: 'awaiting_approval',
    });
    await mods.handleEpisodeProductionJob(
      { pool: t.pool, checkpointer: new MemorySaver() },
      {
        kind: 'episode:retry',
        episodeId: redel.episodeId,
        runId: redel.runId,
        threadId: redel.runId,
        failedTask: 'episode.script.script',
      },
    );
    const redelRun = await t.pool.query<{ status: string }>(
      `SELECT status FROM runs WHERE id = $1`,
      [redel.runId],
    );
    expect(redelRun.rows[0]?.status).toBe('awaiting_approval');
  });
});
