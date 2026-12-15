import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EventBus } from '../../domain/ports.js';
import { loadApiVideoModules } from '../../testing/in-memory-episodes.js';
import { createTestDatabase, interleave, outcome, type TestDatabase } from '../../testing/pg-test-db.js';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function makePgService(
  db: TestDatabase['db'],
  options: { queueError?: string; onQueue?: () => void } = {},
) {
  const mods = await loadApiVideoModules();
  const admitCalls: unknown[] = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];
  const subscribers = new Map<string, Set<(ev: AgentEvent) => void>>();

  const episodeJobQueue = {
    enqueueEpisodeAdmit: vi.fn(async (payload?: unknown) => {
      options.onQueue?.();
      if (options.queueError !== undefined) throw new Error(options.queueError);
      admitCalls.push(payload ?? {});
    }),
  };

  const eventBus: EventBus = {
    async publishEvent(event) {
      publishedEvents.push(event);
      const handlers = subscribers.get(event.runId);
      if (handlers) {
        for (const h of [...handlers]) h(event);
      }
    },
    async publishControl(msg) {
      controlMessages.push(msg);
    },
    async subscribeRunEvents(runId, handler) {
      let set = subscribers.get(runId);
      if (!set) {
        set = new Set();
        subscribers.set(runId, set);
      }
      set.add(handler);
      return async () => {
        subscribers.get(runId)?.delete(handler);
      };
    },
  };

  const repo = new mods.DrizzleEpisodeRepository(db);
  const service = new mods.EpisodesService({
    episodeRepository: repo,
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

  return { mods, repo, service, settingsService, admitCalls, publishedEvents, controlMessages };
}

async function seedEpisode(
  episodeId: string,
  status = 'planned',
  options: {
    outputId?: string;
    step?: 'investigation' | 'script' | 'material' | 'assembly';
    failedTask?: string;
    failedError?: string;
  } = {},
) {
  const chId = `ch_${episodeId}`;
  const seId = `se_${episodeId}`;
  const runId = status === 'planned' ? null : `run_seed_${episodeId}`;
  const runStatus =
    status === 'held'
      ? 'awaiting_approval'
      : status === 'producing'
        ? 'running'
        : status === 'failed'
          ? 'failed'
          : status === 'cancelled'
            ? 'cancelled'
            : status === 'done'
              ? 'completed'
              : 'queued';
  const step = options.step ?? 'investigation';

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
  if (runId) {
    await t.pool.query(
      `INSERT INTO runs (id, status, prompt)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
      [runId, runStatus, `episode-production:${episodeId}`],
    );
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 1, 'queued', $2::jsonb, 'trace_seed')
       ON CONFLICT (run_id, seq) DO NOTHING`,
      [
        runId,
        JSON.stringify({
          startInput: {
            episodeId,
            seriesId: seId,
            channelId: chId,
            fromStep: 'investigation',
            notes: null,
            episodeIdea: { title: 'Episode', question: 'Question?', pitch: 'Pitch.' },
            channelBrief: 'Finance channel brief',
            outputPlan: { types: [] },
            maxRounds: 3,
          },
        }),
      ],
    );
  }
  await t.pool.query(
    `INSERT INTO episodes (
       id, series_id, channel_id, "order", title, question, pitch, status,
       active_run_id, thread_id, current_step, failed_task, failed_error, requested_at
     )
     VALUES ($1, $2, $3, 1, 'Episode', 'Question?', 'Pitch.', $4, $5, $5, $6, $7, $8, now())
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       active_run_id = EXCLUDED.active_run_id,
       thread_id = EXCLUDED.thread_id,
       current_step = EXCLUDED.current_step,
       failed_task = EXCLUDED.failed_task,
       failed_error = EXCLUDED.failed_error`,
    [
      episodeId,
      seId,
      chId,
      status,
      runId,
      status === 'planned' ? null : step,
      status === 'failed' ? (options.failedTask ?? 'episode.script.voice-over') : null,
      status === 'failed' ? (options.failedError ?? 'TTS timeout') : null,
    ],
  );

  if (status !== 'planned') {
    for (const s of ['investigation', 'script', 'material', 'assembly'] as const) {
      const state =
        s === step
          ? status === 'held'
            ? 'held'
            : status === 'failed'
              ? 'failed'
              : status === 'done'
                ? 'done'
                : status === 'producing'
                  ? 'running'
                  : 'waiting'
          : status === 'done'
            ? 'done'
            : 'waiting';
      await t.pool.query(
        `INSERT INTO episode_steps (episode_id, step, state, round)
         VALUES ($1, $2, $3, 0)
         ON CONFLICT (episode_id, step) DO UPDATE SET state = EXCLUDED.state`,
        [episodeId, s, state],
      );
    }
  }

  if (options.outputId) {
    await t.pool.query(
      `INSERT INTO episode_outputs (
         id, episode_id, output_type_id, step, kind, name, approver, status, content
       )
       VALUES ($1, $2, 'ot_research', $3, 'fact-sheet', 'Research', 'owner', 'proposed', '{}'::jsonb)
       ON CONFLICT (id) DO UPDATE SET status = 'proposed', approved_by = NULL`,
      [options.outputId, episodeId, step],
    );
  }

  return { chId, seId, runId };
}

describe('Video Postgres concurrency & invariants (REQ-video-019, REQ-video-020)', () => {
  it('[REQ-video-019.S1] concurrent produce on the same episode returns CONFLICT to the loser (Postgres)', async () => {
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);
    await seedEpisode('ep_c19_s1', 'planned');

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.produce({ episodeId: 'ep_c19_s1' }),
      () => b.service.produce({ episodeId: 'ep_c19_s1' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.EpisodeConflictError);
    expect(a.admitCalls.length + b.admitCalls.length).toBe(1);
    const runs = await t.pool.query(`SELECT id FROM runs WHERE prompt = 'episode-production:ep_c19_s1'`);
    expect(runs.rows).toHaveLength(1);
  });

  it('[REQ-video-019.S2] concurrent approveOutput on the same held output returns CONFLICT to the loser (Postgres)', async () => {
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);
    await seedEpisode('ep_c19_s2', 'held', { outputId: 'out_c19_s2', step: 'investigation' });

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
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    // Case 1: approveOutput held while cancel commits
    const { runId: r1 } = await seedEpisode('ep_c19_s3_a', 'held', { outputId: 'out_c19_s3_a' });
    const rCase1 = await interleave(
      t,
      () => a.service.approveOutput({ episodeId: 'ep_c19_s3_a', outputId: 'out_c19_s3_a' }),
      () => b.service.cancel({ episodeId: 'ep_c19_s3_a' }),
    );
    expect(rCase1.b.ok).toBe(true);
    expect(rCase1.a.ok).toBe(false);
    if (!rCase1.a.ok) expect(rCase1.a.error).toBeInstanceOf(a.mods.EpisodeConflictError);
    expect(a.admitCalls.length).toBe(0);
    const run1 = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [r1]);
    expect(run1.rows[0]?.status).toBe('cancelled');

    // Case 2: cancel held while approveOutput commits (releases gate -> waiting), then cancel still wins
    await seedEpisode('ep_c19_s3_b', 'held', { outputId: 'out_c19_s3_b' });
    const rCase2 = await interleave(
      t,
      () => a.service.cancel({ episodeId: 'ep_c19_s3_b' }),
      () => b.service.approveOutput({ episodeId: 'ep_c19_s3_b', outputId: 'out_c19_s3_b' }),
    );
    expect(rCase2.b.ok).toBe(true);
    expect(rCase2.a.ok).toBe(true);
    const ep2 = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [
      'ep_c19_s3_b',
    ]);
    expect(ep2.rows[0]?.status).toBe('cancelled');

    // Case 3: rework held while approveOutput commits -> rework gets CONFLICT ('busy')
    await seedEpisode('ep_c19_s3_c', 'held', { outputId: 'out_c19_s3_c' });
    const rCase3 = await interleave(
      t,
      () => a.service.rework({ episodeId: 'ep_c19_s3_c', step: 'investigation', notes: 'Redo' }),
      () => b.service.approveOutput({ episodeId: 'ep_c19_s3_c', outputId: 'out_c19_s3_c' }),
    );
    expect(rCase3.b.ok).toBe(true);
    expect(rCase3.a.ok).toBe(false);
    if (!rCase3.a.ok) expect(rCase3.a.error).toBeInstanceOf(a.mods.EpisodeConflictError);
  });

  it('[REQ-video-019.S4] concurrent rework, concurrent retry, and retry racing with cancel let one win (Postgres)', async () => {
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);

    // Concurrent rework
    await seedEpisode('ep_c19_s4_rw', 'held', { step: 'investigation' });
    const rw = await interleave(
      t,
      () => a.service.rework({ episodeId: 'ep_c19_s4_rw', step: 'investigation', notes: 'A' }),
      () => b.service.rework({ episodeId: 'ep_c19_s4_rw', step: 'investigation', notes: 'B' }),
    );
    expect(rw.b.ok).toBe(true);
    expect(rw.a.ok).toBe(false);
    if (!rw.a.ok) expect(rw.a.error).toBeInstanceOf(a.mods.EpisodeConflictError);

    // Concurrent retry
    await seedEpisode('ep_c19_s4_rt', 'failed');
    const rt = await interleave(
      t,
      () => a.service.retry({ episodeId: 'ep_c19_s4_rt' }),
      () => b.service.retry({ episodeId: 'ep_c19_s4_rt' }),
    );
    expect(rt.b.ok).toBe(true);
    expect(rt.a.ok).toBe(false);
    if (!rt.a.ok) expect(rt.a.error).toBeInstanceOf(a.mods.EpisodeConflictError);

    // Cancel held while retry commits -> cancel cancels the newly queued retry run
    await seedEpisode('ep_c19_s4_rc', 'failed');
    const rc = await interleave(
      t,
      () => a.service.cancel({ episodeId: 'ep_c19_s4_rc' }),
      () => b.service.retry({ episodeId: 'ep_c19_s4_rc' }),
    );
    expect(rc.b.ok).toBe(true);
    expect(rc.a.ok).toBe(true);
    const epRc = await t.pool.query<{ status: string; active_run_id: string }>(
      `SELECT status, active_run_id FROM episodes WHERE id = $1`,
      ['ep_c19_s4_rc'],
    );
    expect(epRc.rows[0]?.status).toBe('cancelled');
    const runRc = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [
      epRc.rows[0]?.active_run_id,
    ]);
    expect(runRc.rows[0]?.status).toBe('cancelled');
  });

  it('[REQ-video-019.S5] concurrent cancel returns CONFLICT to loser and refuses non-cancellable states (Postgres)', async () => {
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);
    const { runId } = await seedEpisode('ep_c19_s5', 'producing');
    await seedEpisode('ep_c19_s5_planned', 'planned');
    await seedEpisode('ep_c19_s5_done', 'done');
    await seedEpisode('ep_c19_s5_failed', 'failed');

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.cancel({ episodeId: 'ep_c19_s5' }),
      () => b.service.cancel({ episodeId: 'ep_c19_s5' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.EpisodeConflictError);
    const runRow = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId]);
    expect(runRow.rows[0]?.status).toBe('cancelled');

    for (const id of ['ep_c19_s5_planned', 'ep_c19_s5_done', 'ep_c19_s5_failed']) {
      await expect(b.service.cancel({ episodeId: id })).rejects.toBeInstanceOf(
        b.mods.EpisodeConflictError,
      );
    }
  });

  it('[REQ-video-019.S6] concurrent episode:admit and updateSettings never exceed episodesInProduction (Postgres)', async () => {
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);
    await seedEpisode('ep_c19_s6_1', 'waiting');
    await seedEpisode('ep_c19_s6_2', 'waiting');

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.settingsService.updateSettings({ episodesInProduction: 2 }),
      () => b.settingsService.updateSettings({ episodesInProduction: 3 }),
    );

    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(a.admitCalls.length + b.admitCalls.length).toBe(2);
    const finalSettings = await b.settingsService.getSettings();
    expect(finalSettings.episodesInProduction).toBe(2);
  });

  it('[REQ-video-019.S7] failed enqueue after commit closes queued run or reverts gate release (Postgres)', async () => {
    const failing = await makePgService(t.db, { queueError: 'Redis down' });
    await seedEpisode('ep_c19_s7_prod', 'planned');
    await seedEpisode('ep_c19_s7_held', 'held', { outputId: 'out_c19_s7_held' });

    await expect(failing.service.produce({ episodeId: 'ep_c19_s7_prod' })).rejects.toThrow(
      /Redis down/,
    );
    const row = await t.pool.query<{ status: string; failed_error: string | null; active_run_id: string }>(
      `SELECT status, failed_error, active_run_id FROM episodes WHERE id = $1`,
      ['ep_c19_s7_prod'],
    );
    expect(row.rows[0]?.status).toBe('failed');
    expect(row.rows[0]?.failed_error).toContain('Could not queue the job: Redis down');
    const runRow = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [
      row.rows[0]?.active_run_id,
    ]);
    expect(runRow.rows[0]?.status).toBe('failed');

    await expect(
      failing.service.approveOutput({ episodeId: 'ep_c19_s7_held', outputId: 'out_c19_s7_held' }),
    ).rejects.toThrow(/Redis down/);
    const heldRow = await t.pool.query<{ status: string }>(
      `SELECT status FROM episodes WHERE id = $1`,
      ['ep_c19_s7_held'],
    );
    expect(heldRow.rows[0]?.status).toBe('held');
  });

  it('[REQ-video-019.S8] failed enqueue double failure preserves original reason and publishes failed event in finally (Postgres)', async () => {
    const firedChecks: Array<() => boolean> = [];
    const armCatchFailure = () => {
      firedChecks.push(
        t.gate.failNext(
          (sql) => /\bfor\s+(update|share)\b/i.test(sql),
          'connection terminated unexpectedly',
        ).fired,
      );
    };

    // Case 1: Redis down + catch failQueuedRun fails once -> finally preserves reason and publishes failed event
    const svc1 = await makePgService(t.gatedDb, { queueError: 'Redis down', onQueue: armCatchFailure });
    await seedEpisode('ep_c19_s8_1', 'planned');
    const r1 = await outcome(svc1.service.produce({ episodeId: 'ep_c19_s8_1' }));
    t.gate.disarm();
    expect(r1.ok).toBe(false);
    expect(firedChecks.length > 0 && firedChecks.every((f) => f())).toBe(true);
    const row1 = await t.pool.query<{ status: string; failed_error: string | null }>(
      `SELECT status, failed_error FROM episodes WHERE id = $1`,
      ['ep_c19_s8_1'],
    );
    expect(row1.rows[0]?.status).toBe('failed');
    expect(row1.rows[0]?.failed_error).toBe('Could not queue the job: Redis down');
    expect(row1.rows[0]?.failed_error).not.toContain('unknown error');
    expect(svc1.publishedEvents.some((e) => e.type === 'failed')).toBe(true);

    // Case 2: empty error message '' -> still triggers finally cleanup (firstErrorMessage !== null)
    const svc2 = await makePgService(t.gatedDb, { queueError: '', onQueue: armCatchFailure });
    await seedEpisode('ep_c19_s8_2', 'planned');
    const r2 = await outcome(svc2.service.produce({ episodeId: 'ep_c19_s8_2' }));
    t.gate.disarm();
    expect(r2.ok).toBe(false);
    const row2 = await t.pool.query<{ status: string; failed_error: string | null }>(
      `SELECT status, failed_error FROM episodes WHERE id = $1`,
      ['ep_c19_s8_2'],
    );
    expect(row2.rows[0]?.status).toBe('failed');
    expect(row2.rows[0]?.failed_error).toBe('Could not queue the job: ');
    expect(svc2.publishedEvents.some((e) => e.type === 'failed')).toBe(true);
  });

  it('[REQ-video-019.S9] series.delete vs owner actions and failQueuedRun vs cancel settle cleanly (Postgres)', async () => {
    const a = await makePgService(t.gatedDb);
    const b = await makePgService(t.db);
    const { seId } = await seedEpisode('ep_c19_s9_del', 'planned');

    // series.delete held while produce commits -> cascade deletes all episode rows
    const delRace = await interleave(
      t,
      async () => {
        await t.gatedDb.execute?.(`DELETE FROM series WHERE id = '${seId}'`);
        return 'deleted';
      },
      () => b.service.produce({ episodeId: 'ep_c19_s9_del' }),
    );
    expect(delRace.a.ok).toBe(true);
    const remaining = await t.pool.query(`SELECT id FROM episodes WHERE id = 'ep_c19_s9_del'`);
    expect(remaining.rows).toHaveLength(0);

    // failQueuedRun held while cancel commits -> CAS 0 rows (no-op), episode stays cancelled
    const { runId } = await seedEpisode('ep_c19_s9_fq', 'waiting');
    const fqRace = await interleave(
      t,
      () =>
        a.repo.failQueuedRun(
          'ep_c19_s9_fq',
          runId!,
          'episode.investigation.fact-sheet',
          'Could not queue the job: Redis down',
          new Date(),
        ),
      () => b.service.cancel({ episodeId: 'ep_c19_s9_fq' }),
    );
    expect(fqRace.b.ok).toBe(true);
    expect(fqRace.a.ok).toBe(true);
    if (fqRace.a.ok) expect(fqRace.a.value.failedEvent).toBeNull();
    const epFq = await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [
      'ep_c19_s9_fq',
    ]);
    expect(epFq.rows[0]?.status).toBe('cancelled');
  });

  it('[REQ-video-020.S2] run-creating transactions store startInput in seq-1 queued event in Postgres', async () => {
    const svc = await makePgService(t.db);
    await seedEpisode('ep_c20_s2', 'planned');

    const { runId } = await svc.service.produce({ episodeId: 'ep_c20_s2' });
    const ev = await t.pool.query<{ type: string; payload: { startInput?: unknown } }>(
      `SELECT type, payload FROM run_events WHERE run_id = $1 AND seq = 1`,
      [runId],
    );
    expect(ev.rows[0]?.type).toBe('queued');
    expect(ev.rows[0]?.payload.startInput).toBeDefined();
  });

  it('[REQ-video-020.S3] every committed terminal failed or cancelled event is published to eventBus (Postgres)', async () => {
    const failing = await makePgService(t.db, { queueError: 'Redis down' });
    const ok = await makePgService(t.db);
    await seedEpisode('ep_c20_s3_fail', 'planned');
    await seedEpisode('ep_c20_s3_cancel', 'producing');
    await seedEpisode('ep_c20_s3_rework', 'held');

    await expect(failing.service.produce({ episodeId: 'ep_c20_s3_fail' })).rejects.toThrow();
    expect(failing.publishedEvents.some((e) => e.type === 'failed')).toBe(true);

    await ok.service.cancel({ episodeId: 'ep_c20_s3_cancel' });
    expect(ok.publishedEvents.some((e) => e.type === 'cancelled')).toBe(true);

    ok.publishedEvents.length = 0;
    await ok.service.rework({ episodeId: 'ep_c20_s3_rework', step: 'investigation', notes: 'Redo' });
    expect(ok.publishedEvents.some((e) => e.type === 'cancelled')).toBe(true);
  });

  it('[REQ-video-019.S11] approveOutput returns post-write waiting status and revertApprove restores step state to held (Postgres)', async () => {
    const ok = await makePgService(t.db);
    await seedEpisode('ep_c19_s11_a', 'held', { outputId: 'out_c19_s11_a', step: 'investigation' });
    const approved = await ok.service.approveOutput({
      episodeId: 'ep_c19_s11_a',
      outputId: 'out_c19_s11_a',
    });
    expect(approved.episode.status).toBe('waiting');

    const failing = await makePgService(t.db, { queueError: 'Redis down' });
    await seedEpisode('ep_c19_s11_b', 'held', { outputId: 'out_c19_s11_b', step: 'investigation' });
    await expect(
      failing.service.approveOutput({ episodeId: 'ep_c19_s11_b', outputId: 'out_c19_s11_b' }),
    ).rejects.toThrow(/Redis down/);

    const ep = await t.pool.query<{ status: string }>(
      `SELECT status FROM episodes WHERE id = 'ep_c19_s11_b'`,
    );
    const step = await t.pool.query<{ state: string }>(
      `SELECT state FROM episode_steps WHERE episode_id = 'ep_c19_s11_b' AND step = 'investigation'`,
    );
    expect(ep.rows[0]?.status).toBe('held');
    expect(step.rows[0]?.state).toBe('held');
  });
});
