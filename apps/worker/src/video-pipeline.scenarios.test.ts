import {
  createPostgresCheckpointer,
  FakeEpisodeWriterModel,
  FakeRenderer,
  FakeTts,
  measureScript,
  measureShotList,
  measureVideo,
  type EpisodeWriterModelPort,
  type PlaybookPort,
  type TtsPort,
  type VideoRendererPort,
} from '@aio/domain-agent';
import { buildEpisodeCompositionProps } from '@aio/video';
import { existsSync, rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';
import { loadWorkerVideoModules, seedVideoBaseInPg } from './testing/video-harness.js';

let t: WorkerTestDatabase;
let managedCp: ReturnType<typeof createPostgresCheckpointer>;
let dbUrl: string;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  const dbRes = await t.pool.query<{ db: string }>('SELECT current_database() AS db');
  const dbName = dbRes.rows[0]!.db;
  dbUrl = `postgresql://app:app@127.0.0.1:15432/${dbName}`;
  managedCp = createPostgresCheckpointer(dbUrl, 'langgraph');
  await managedCp.setup();
}, 60_000);

afterAll(async () => {
  await managedCp?.close();
  await t?.close();
  rmSync('/tmp/aio-video-test-media', { recursive: true, force: true });
});

function makeFinancePlan(overrides: { ownerSteps?: string[]; omitDisclaimer?: boolean } = {}) {
  const owner = new Set(overrides.ownerSteps ?? []);
  const types = [
    {
      id: 'ot_research',
      step: 'investigation',
      kind: 'fact-sheet',
      name: 'Research',
      approver: owner.has('investigation') ? 'owner' : 'agent',
      checklist: ['Facts cite primary sources'],
    },
    {
      id: 'ot_clippings',
      step: 'investigation',
      kind: 'clippings',
      name: 'Clippings',
      approver: 'agent',
      checklist: [],
    },
    {
      id: 'ot_script',
      step: 'script',
      kind: 'script',
      name: 'Script',
      approver: owner.has('script') ? 'owner' : 'agent',
      checklist: ['Spoken voice'],
    },
    ...(overrides.omitDisclaimer
      ? []
      : [
          {
            id: 'ot_disclaimer',
            step: 'script',
            kind: 'document',
            name: 'Disclaimer',
            approver: 'agent',
            checklist: ['Clear disclaimer'],
          },
        ]),
    {
      id: 'ot_vo',
      step: 'script',
      kind: 'voice-over',
      name: 'Voice-over',
      approver: owner.has('script') ? 'owner' : 'agent',
      checklist: [],
    },
    {
      id: 'ot_shots',
      step: 'script',
      kind: 'shot-list',
      name: 'Shot list',
      approver: 'agent',
      checklist: [],
    },
    {
      id: 'ot_moves',
      step: 'material',
      kind: 'moves',
      name: 'Moves',
      approver: owner.has('material') ? 'owner' : 'agent',
      checklist: [],
    },
    {
      id: 'ot_renders',
      step: 'material',
      kind: 'cut-renders',
      name: 'Cut renders',
      approver: 'agent',
      checklist: [],
    },
    {
      id: 'ot_video',
      step: 'assembly',
      kind: 'video',
      name: 'Video',
      approver: owner.has('assembly') ? 'owner' : 'agent',
      checklist: [],
    },
    {
      id: 'ot_package',
      step: 'assembly',
      kind: 'package',
      name: 'Package',
      approver: 'agent',
      checklist: [],
    },
    {
      id: 'ot_thumb_a',
      step: 'assembly',
      kind: 'thumbnail',
      name: 'Thumbnail A',
      approver: 'agent',
      checklist: [],
    },
    {
      id: 'ot_thumb_b',
      step: 'assembly',
      kind: 'thumbnail',
      name: 'Thumbnail B',
      approver: 'agent',
      checklist: [],
    },
    {
      id: 'ot_shorts',
      step: 'assembly',
      kind: 'shorts',
      name: 'Shorts',
      approver: 'agent',
      checklist: [],
    },
  ];
  return { types, salvage: 'ai' as const };
}

async function makeReadyPlaybookPort(): Promise<{
  port: PlaybookPort;
  resolveCalls: Array<Record<string, unknown>>;
  useCalls: Array<Record<string, unknown>>;
}> {
  await t.pool.query(
    `INSERT INTO playbook_moves (id, key, name)
     VALUES ('mv_number_lands', 'number-lands', 'Number Lands')
     ON CONFLICT (id) DO NOTHING`,
  );
  await t.pool.query(
    `INSERT INTO playbook_move_versions (id, move_id, version_number, status, build_status, intent, evidence_types)
     VALUES ('mv_v1', 'mv_number_lands', 1, 'approved', 'ready', 'visual proof', '["magnitude"]'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
  );
  const resolveCalls: Array<Record<string, unknown>> = [];
  const useCalls: Array<Record<string, unknown>> = [];
  const port: PlaybookPort = {
    resolveSceneNeed: async (input) => {
      resolveCalls.push(input as unknown as Record<string, unknown>);
      return {
        outcome: 'pulled',
        move: {
          moveId: 'mv_number_lands',
          key: 'number-lands',
          moveVersionId: 'mv_v1',
          status: 'approved',
          buildStatus: 'ready',
        },
      };
    },
    getMove: async () => null,
    createMoveUse: async (input) => {
      useCalls.push(input as unknown as Record<string, unknown>);
      const id = `mu_${input.episodeId}_${useCalls.length}`;
      await t.pool.query(
        `INSERT INTO playbook_move_uses (id, move_version_id, episode_id, cut_ref, variant, fills, anchors)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [
          id,
          input.moveVersionId,
          input.episodeId,
          input.cutRef,
          input.variant,
          JSON.stringify(input.fills),
          JSON.stringify(input.anchors),
        ],
      );
      return { id };
    },
  };
  return { port, resolveCalls, useCalls };
}

function makeStartInput(episodeId: string, outputPlan: ReturnType<typeof makeFinancePlan>) {
  return {
    episodeId,
    seriesId: `se_${episodeId}`,
    channelId: `ch_${episodeId}`,
    fromStep: 'investigation' as const,
    notes: null,
    episodeIdea: {
      title: 'Liquidity Freeze',
      question: 'Why did repo markets freeze?',
      pitch: 'Trace collateral chains.',
    },
    channelBrief: 'Finance channel brief',
    outputPlan,
    maxRounds: 3,
  };
}

describe('Video pipeline, script/narration, cuts/moves, and assembly scenarios', () => {
  it('[REQ-video-003.S1] finance preset produces all planned outputs in order with out-of-scope kinds skipped', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_03_s1',
      runId: 'run_vp_03_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort } = await makeReadyPlaybookPort();
    const plan = makeFinancePlan();

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, plan),
      },
    );

    const ep = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(ep?.status).toBe('done');

    const outputs = (
      await t.pool.query<{ name: string; kind: string; step: string; status: string; note: string | null }>(
        `SELECT name, kind, step, status, note FROM episode_outputs WHERE episode_id = $1`,
        [episodeId],
      )
    ).rows;
    const byName = new Map(outputs.map((o) => [o.name, o]));
    expect(byName.get('Research')?.status).toBe('approved');
    expect(byName.get('Clippings')?.status).toBe('skipped');
    expect(byName.get('Clippings')?.note).toBe('Not built in Stage 4');
    expect(byName.get('Script')?.status).toBe('approved');
    expect(byName.get('Disclaimer')?.status).toBe('approved');
    expect(byName.get('Voice-over')?.status).toBe('approved');
    expect(byName.get('Shot list')?.status).toBe('approved');
    expect(byName.get('Moves')?.status).toBe('approved');
    expect(byName.get('Cut renders')?.status).toBe('approved');
    expect(byName.get('Video')?.status).toBe('approved');
    for (const skipped of ['Package', 'Thumbnail A', 'Thumbnail B', 'Shorts']) {
      expect(byName.get(skipped)?.status).toBe('skipped');
      expect(byName.get(skipped)?.note).toBe('Not built in Stage 4');
    }
  });

  it('[REQ-video-003.S2] an output type removed from the channel plan is not produced', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_03_s2',
      runId: 'run_vp_03_s2',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort } = await makeReadyPlaybookPort();
    const plan = makeFinancePlan({ omitDisclaimer: true });

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, plan),
      },
    );

    const docs = (
      await t.pool.query(
        `SELECT id FROM episode_outputs WHERE episode_id = $1 AND step = 'script' AND kind = 'document'`,
        [episodeId],
      )
    ).rows;
    expect(docs).toHaveLength(0);
  });

  it('[REQ-video-004.S1] revision loop passes in round 2 and records all rounds in reviewRun', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_04_s1',
      runId: 'run_vp_04_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort } = await makeReadyPlaybookPort();

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: true }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    const scriptOut = (
      await t.pool.query<{ status: string; review_run: { passed: boolean; rounds: unknown[] } }>(
        `SELECT status, review_run FROM episode_outputs WHERE episode_id = $1 AND kind = 'script'`,
        [episodeId],
      )
    ).rows[0];
    expect(scriptOut?.review_run?.passed).toBe(true);
    expect(scriptOut?.review_run?.rounds).toHaveLength(2);
    expect(['approved', 'proposed']).toContain(scriptOut?.status);
  });

  it('[REQ-video-004.S2] exhausted checklist stops episode with checklistExhausted true and halts later steps', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_04_s2',
      runId: 'run_vp_04_s2',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        modelPort: new FakeEpisodeWriterModel({ unfixable: true }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    const ep = (
      await t.pool.query<{ status: string; failed_task: string | null; checklist_exhausted: boolean }>(
        `SELECT status, failed_task, checklist_exhausted FROM episodes WHERE id = $1`,
        [episodeId],
      )
    ).rows[0];
    expect(ep).toEqual({
      status: 'failed',
      failed_task: 'episode.investigation.fact-sheet',
      checklist_exhausted: true,
    });
    const research = (
      await t.pool.query<{ status: string }>(
        `SELECT status FROM episode_outputs WHERE episode_id = $1 AND kind = 'fact-sheet'`,
        [episodeId],
      )
    ).rows[0];
    expect(research?.status).toBe('failed');
    const scriptStep = (
      await t.pool.query<{ state: string }>(
        `SELECT state FROM episode_steps WHERE episode_id = $1 AND step = 'script'`,
        [episodeId],
      )
    ).rows[0];
    expect(scriptStep?.state).toBe('waiting');
  });

  it('[REQ-video-005.S1] owner-reviewed step holds durably at interrupt gate and survives worker restart', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_05_s1',
      runId: 'run_vp_05_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });

    let factSheetDraftCalls = 0;
    const baseModel = new FakeEpisodeWriterModel({ failRound1: false });
    const countingModel: EpisodeWriterModelPort = {
      draftOutput: async (input) => {
        if (input.kind === 'fact-sheet') factSheetDraftCalls += 1;
        return baseModel.draftOutput(input);
      },
      reviewOutput: (input) => baseModel.reviewOutput(input),
      reviseOutput: (input) => baseModel.reviseOutput(input),
    };
    const { port: playbookPort } = await makeReadyPlaybookPort();
    const plan = makeFinancePlan({ ownerSteps: ['investigation'] });
    const startInput = makeStartInput(episodeId, plan);

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        modelPort: countingModel,
        playbookPort,
        mediaDir: '/tmp/aio-video-test-media',
      },
      { kind: 'episode:start', episodeId, runId, threadId: runId, startInput },
    );

    const epHeld = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    const stepHeld = (
      await t.pool.query<{ state: string }>(
        `SELECT state FROM episode_steps WHERE episode_id = $1 AND step = 'investigation'`,
        [episodeId],
      )
    ).rows[0];
    const research = (
      await t.pool.query<{ status: string; approved_by: string | null }>(
        `SELECT status, approved_by FROM episode_outputs WHERE episode_id = $1 AND kind = 'fact-sheet'`,
        [episodeId],
      )
    ).rows[0];
    const runHeld = (
      await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId])
    ).rows[0];

    expect(epHeld?.status).toBe('held');
    expect(stepHeld?.state).toBe('held');
    expect(research).toEqual({ status: 'proposed', approved_by: null });
    expect(runHeld?.status).toBe('awaiting_approval');
    expect(factSheetDraftCalls).toBe(1);

    // Simulate worker restart: fresh PostgresSaver instance on the same DB
    const restartedCp = createPostgresCheckpointer(dbUrl, 'langgraph');
    await restartedCp.setup();
    try {
      await t.pool.query(
        `UPDATE episode_outputs SET status = 'approved', approved_by = 'owner' WHERE episode_id = $1 AND kind = 'fact-sheet'`,
        [episodeId],
      );
      await t.pool.query(`UPDATE episodes SET status = 'producing' WHERE id = $1`, [episodeId]);

      await worker.handleEpisodeProductionJob(
        {
          pool: t.pool,
          checkpointer: restartedCp.checkpointer,
          modelPort: countingModel,
          playbookPort,
          mediaDir: '/tmp/aio-video-test-media',
        },
        { kind: 'episode:resume', episodeId, runId, threadId: runId, approved: true },
      );
    } finally {
      await restartedCp.close();
    }

    // Investigation must NOT be re-executed after restart + resume
    expect(factSheetDraftCalls).toBe(1);
    const epDone = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(epDone?.status).toBe('done');
  });

  it('[REQ-video-005.S2] full vibe runs to completion unattended with all built outputs approved by agent', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_05_s2',
      runId: 'run_vp_05_s2',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort } = await makeReadyPlaybookPort();

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    const ep = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(ep?.status).toBe('done');
    const approvals = (
      await t.pool.query(
        `SELECT seq FROM run_events WHERE run_id = $1 AND type = 'awaiting_approval'`,
        [runId],
      )
    ).rows;
    expect(approvals).toHaveLength(0);
    const builtOutputs = (
      await t.pool.query<{ status: string; approved_by: string | null }>(
        `SELECT status, approved_by FROM episode_outputs WHERE episode_id = $1 AND status <> 'skipped'`,
        [episodeId],
      )
    ).rows;
    expect(builtOutputs.length).toBeGreaterThan(0);
    for (const out of builtOutputs) {
      expect(out.status).toBe('approved');
      expect(out.approved_by).toBe('agent');
    }
  });

  it('[REQ-video-008.S1] transient TTS failure names exact failedTask and Retry skips completed earlier tasks', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId: run1 } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_08_s1',
      runId: 'run_vp_08_s1_r1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });

    let scriptDraftCalls = 0;
    const baseModel = new FakeEpisodeWriterModel({ failRound1: false });
    const countingModel: EpisodeWriterModelPort = {
      draftOutput: async (input) => {
        if (input.kind === 'script') scriptDraftCalls += 1;
        return baseModel.draftOutput(input);
      },
      reviewOutput: (input) => baseModel.reviewOutput(input),
      reviseOutput: (input) => baseModel.reviseOutput(input),
    };
    const { port: playbookPort } = await makeReadyPlaybookPort();
    const startInput = makeStartInput(episodeId, makeFinancePlan());
    const admitCalls: unknown[] = [];

    const failingTts: TtsPort = {
      synthesize: async () => {
        throw new Error('TTS transient timeout');
      },
    };

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        modelPort: countingModel,
        ttsPort: failingTts,
        playbookPort,
        enqueueAdmit: async (p: unknown) => {
          admitCalls.push(p ?? {});
        },
        mediaDir: '/tmp/aio-video-test-media',
      },
      { kind: 'episode:start', episodeId, runId: run1, threadId: run1, startInput },
    );

    const epFailed = (
      await t.pool.query<{ status: string; failed_task: string | null; checklist_exhausted: boolean }>(
        `SELECT status, failed_task, checklist_exhausted FROM episodes WHERE id = $1`,
        [episodeId],
      )
    ).rows[0];
    expect(epFailed).toEqual({
      status: 'failed',
      failed_task: 'episode.script.voice-over',
      checklist_exhausted: false,
    });
    expect(admitCalls.length).toBeGreaterThanOrEqual(1);
    expect(scriptDraftCalls).toBe(1);

    // Retry with a new runId on the same threadId = run1 and healthy TTS
    const run2 = 'run_vp_08_s1_r2';
    await t.pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, 'queued', $2)`, [
      run2,
      `episode-production:${episodeId}`,
    ]);
    await t.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, 1, 'queued', $2::jsonb, 'trace_r2')`,
      [run2, JSON.stringify({ startInput })],
    );
    await t.pool.query(
      `UPDATE episodes SET status = 'producing', active_run_id = $2, thread_id = $3, failed_task = NULL, failed_error = NULL WHERE id = $1`,
      [episodeId, run2, run1],
    );

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        modelPort: countingModel,
        playbookPort,
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:retry',
        episodeId,
        runId: run2,
        threadId: run1,
        failedTask: 'episode.script.voice-over',
      },
    );

    // Script must NOT be re-executed on retry
    expect(scriptDraftCalls).toBe(1);
    const vo = (
      await t.pool.query<{ status: string }>(
        `SELECT status FROM episode_outputs WHERE episode_id = $1 AND kind = 'voice-over'`,
        [episodeId],
      )
    ).rows[0];
    expect(['approved', 'proposed']).toContain(vo?.status);
  });

  it('[REQ-video-009.S1] orphaned producing run is swept to failed naming last step task and frees slot', async () => {
    const worker = await loadWorkerVideoModules();
    await t.pool.query(`UPDATE production_settings SET episodes_in_production = 1 WHERE id = 'default'`);
    // Ensure no other producing episodes block admission in this shared DB
    await t.pool.query(`UPDATE episodes SET status = 'done' WHERE status = 'producing'`);

    const { episodeId: ep1, runId: run1 } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_09_s1_a',
      runId: 'run_vp_09_s1_a',
      episodeStatus: 'producing',
      runStatus: 'running',
      lastStepTask: 'episode.material.moves',
      lastEventAgeMs: 900_000,
    });
    const { episodeId: ep2 } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_09_s1_b',
      runId: 'run_vp_09_s1_b',
      episodeStatus: 'waiting',
      runStatus: 'queued',
    });

    const result = await worker.handleEpisodeSweepJob({
      pool: t.pool,
      deadAfterMs: 600_000,
      hasLiveJob: async () => false,
      enqueueAdmit: async () => {},
    });

    expect(result.swept).toContain(ep1);
    const row1 = (
      await t.pool.query<{ status: string; failed_task: string | null; failed_error: string | null }>(
        `SELECT status, failed_task, failed_error FROM episodes WHERE id = $1`,
        [ep1],
      )
    ).rows[0];
    expect(row1).toEqual({
      status: 'failed',
      failed_task: 'episode.material.moves',
      failed_error: 'No worker was running episode.material.moves',
    });
    const r1 = (
      await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [run1])
    ).rows[0];
    expect(r1?.status).toBe('failed');
    const row2 = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [ep2])
    ).rows[0];
    expect(row2?.status).toBe('producing');
  });

  it('[REQ-video-009.S2] producing episode waiting on delayed outside-needs recheck is not swept', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_09_s2',
      runId: 'run_vp_09_s2',
      episodeStatus: 'producing',
      runStatus: 'running',
      lastStepTask: 'episode.material.moves',
      lastEventAgeMs: 900_000,
    });

    const result = await worker.handleEpisodeSweepJob({
      pool: t.pool,
      deadAfterMs: 600_000,
      hasLiveJob: async (id: string) => id === runId,
    });

    expect(result.swept).not.toContain(episodeId);
    const row = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(row?.status).toBe('producing');
    const failedEvs = (
      await t.pool.query(`SELECT seq FROM run_events WHERE run_id = $1 AND type = 'failed'`, [runId])
    ).rows;
    expect(failedEvs).toHaveLength(0);
  });

  it('[REQ-video-012.S1] measureScript quotes report signposts and enumerations and drives round-2 revision', async () => {
    const res = measureScript({
      chapters: [
        {
          order: 1,
          title: 'Method',
          text: 'First, the method. One. Check debt. Two. Check cash. Three. Check margins.',
          spokenText: 'First, the method. One. Check debt. Two. Check cash. Three. Check margins.',
        },
      ],
    });
    expect(res.chapters[0]?.signposts.length).toBeGreaterThan(0);
    expect(res.chapters[0]?.enumerations.length).toBeGreaterThan(0);

    const model = new FakeEpisodeWriterModel({ failRound1: true });
    const round1 = await model.reviewOutput({
      kind: 'script',
      round: 1,
      checklist: ['Spoken voice'],
      content: {},
      measures: res as unknown as Record<string, unknown>,
    });
    expect(round1.allPassed).toBe(false);
    const round2 = await model.reviewOutput({
      kind: 'script',
      round: 2,
      checklist: ['Spoken voice'],
      content: {},
      measures: res as unknown as Record<string, unknown>,
    });
    expect(round2.allPassed).toBe(true);
  });

  it('[REQ-video-012.S2] spokenText spells out numbers, percent signs, dollar signs, and tickers', async () => {
    const model = new FakeEpisodeWriterModel();
    const draft = (await model.draftOutput({
      kind: 'script',
      episodeIdea: { title: 'Earnings', question: 'How did Q4 go?', pitch: 'Revenue rose 12% to $3.4B in Q4.' },
      channelBrief: 'Finance',
      brief: 'Script',
      checklist: [],
      round: 1,
      sources: {},
      notes: null,
    })) as { chapters: Array<{ spokenText: string }> };
    expect(draft.chapters.length).toBeGreaterThan(0);
    for (const ch of draft.chapters) {
      expect(ch.spokenText).not.toMatch(/[0-9%$]/);
    }
  });

  it('[REQ-video-013.S1] FakeTts produces deterministic word timings and writes silent WAV under MEDIA_DIR', async () => {
    const tts = new FakeTts({ mediaDir: '/tmp/aio-video-test-media' });
    const out = await tts.synthesize({
      episodeId: 'ep_tts_1',
      chapterOrder: 1,
      spokenText: 'Saylor bought more. Why?',
    });
    expect(out.durationSec).toBeCloseTo(2.2, 5);
    expect(out.words).toEqual([
      { text: 'Saylor', startSec: 0.0, endSec: 0.4 },
      { text: 'bought', startSec: 0.4, endSec: 0.8 },
      { text: 'more.', startSec: 0.8, endSec: 1.2 },
      { text: 'Why?', startSec: 1.5, endSec: 1.9 },
    ]);
    expect(out.audioRef).toBe('/media/episodes/ep_tts_1/chapter-1.wav');
    expect(existsSync('/tmp/aio-video-test-media/episodes/ep_tts_1/chapter-1.wav')).toBe(true);
  });

  it('[REQ-video-013.S2] voice-over speaks spokenText only and completes before shot-list starts', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_13_s2',
      runId: 'run_vp_13_s2',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });

    const synthesizedTexts: string[] = [];
    const baseTts = new FakeTts({ mediaDir: '/tmp/aio-video-test-media' });
    const spyTts: TtsPort = {
      synthesize: async (input) => {
        synthesizedTexts.push(input.spokenText);
        return baseTts.synthesize(input);
      },
    };
    const baseModel = new FakeEpisodeWriterModel({ failRound1: false });
    const customModel: EpisodeWriterModelPort = {
      draftOutput: async (input) => {
        if (input.kind === 'script') {
          return {
            chapters: [
              {
                order: 1,
                title: 'Opening',
                text: 'Revenue rose 12% this year.',
                spokenText: 'Revenue rose twelve percent this year.',
              },
            ],
          };
        }
        return baseModel.draftOutput(input);
      },
      reviewOutput: (input) => baseModel.reviewOutput(input),
      reviseOutput: (input) => baseModel.reviseOutput(input),
    };
    const { port: playbookPort } = await makeReadyPlaybookPort();

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        modelPort: customModel,
        ttsPort: spyTts,
        playbookPort,
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    expect(synthesizedTexts).toEqual(['Revenue rose twelve percent this year.']);
    expect(synthesizedTexts.join(' ')).not.toContain('12%');

    const stepEvs = (
      await t.pool.query<{ payload: { taskName?: string; node?: string } }>(
        `SELECT payload FROM run_events WHERE run_id = $1 AND type = 'step' ORDER BY seq ASC`,
        [runId],
      )
    ).rows.map((r) => r.payload.node ?? r.payload.taskName);
    const voIdx = stepEvs.indexOf('episode.script.voice-over');
    const shotIdx = stepEvs.indexOf('episode.script.shot-list');
    expect(voIdx).toBeGreaterThanOrEqual(0);
    expect(shotIdx).toBeGreaterThan(voIdx);
  });

  it('[REQ-video-014.S1] cuts cover every chapter narration word contiguously with voice-over timings', async () => {
    const ok = measureShotList({
      chapters: [{ chapterOrder: 1, wordCount: 120 }],
      cuts: [
        {
          chapterOrder: 1,
          order: 1,
          wordStart: 0,
          wordEnd: 59,
          startSec: 0,
          endSec: 24,
          sceneNeed: { intent: 'a', evidence: 'magnitude' },
        },
        {
          chapterOrder: 1,
          order: 2,
          wordStart: 60,
          wordEnd: 119,
          startSec: 24,
          endSec: 48,
          sceneNeed: { intent: 'b', evidence: 'magnitude' },
        },
      ],
    });
    expect(ok.passed).toBe(true);
    expect(ok.problems).toEqual([]);
  });

  it('[REQ-video-014.S2] measureShotList rejects gaps, >75s cuts, and out-of-range anchors', async () => {
    const gap = measureShotList({
      chapters: [{ chapterOrder: 2, wordCount: 50 }],
      cuts: [
        {
          chapterOrder: 2,
          order: 1,
          wordStart: 0,
          wordEnd: 39,
          startSec: 0,
          endSec: 16,
          sceneNeed: { intent: 'x', evidence: 'magnitude' },
        },
        {
          chapterOrder: 2,
          order: 2,
          wordStart: 45,
          wordEnd: 49,
          startSec: 18,
          endSec: 20,
          sceneNeed: { intent: 'y', evidence: 'magnitude' },
        },
      ],
    });
    expect(gap.passed).toBe(false);
    expect(gap.problems.join(' ')).toContain('Chapter 2 words 40–44 are in no cut');

    const tooLong = measureShotList({
      chapters: [{ chapterOrder: 1, wordCount: 10 }],
      cuts: [
        {
          chapterOrder: 1,
          order: 1,
          wordStart: 0,
          wordEnd: 9,
          startSec: 0,
          endSec: 76,
          sceneNeed: { intent: 'x', evidence: 'magnitude' },
        },
      ],
    });
    expect(tooLong.passed).toBe(false);

    const badAnchor = measureShotList({
      chapters: [{ chapterOrder: 1, wordCount: 10 }],
      cuts: [
        {
          chapterOrder: 1,
          order: 1,
          wordStart: 0,
          wordEnd: 9,
          startSec: 0,
          endSec: 4,
          sceneNeed: {
            intent: 'x',
            evidence: 'magnitude',
            anchors: [{ beat: 'land', wordIndex: 15 }],
          },
        },
      ],
    });
    expect(badAnchor.passed).toBe(false);
  });

  it('[REQ-video-015.S1] pulls an existing ready move and records MoveUse without enqueueing a build', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_15_s1',
      runId: 'run_vp_15_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort, resolveCalls, useCalls } = await makeReadyPlaybookPort();

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    expect(resolveCalls.length).toBeGreaterThan(0);
    // Graph must preserve cut sceneNeed from shot-list into material (D9)
    expect(resolveCalls[0]?.evidence).toBe('magnitude');
    expect(useCalls.length).toBe(resolveCalls.length);
    const cuts = (
      await t.pool.query<{ status: string; move_version_id: string | null; move_use_id: string | null }>(
        `SELECT status, move_version_id, move_use_id FROM cuts WHERE episode_id = $1`,
        [episodeId],
      )
    ).rows;
    expect(cuts.length).toBeGreaterThan(0);
    for (const cut of cuts) {
      expect(cut.status).toBe('composed');
      expect(cut.move_version_id).toBe('mv_v1');
      expect(cut.move_use_id).toBeTruthy();
    }
  });

  it('[REQ-video-015.S2] creates a move, pauses at outside interrupt keeping slot, and resumes when ready', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_15_s2',
      runId: 'run_vp_15_s2',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });

    let ready = false;
    const enqueuedJobs: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const playbookPort: PlaybookPort = {
      resolveSceneNeed: async () => ({
        outcome: 'created',
        move: {
          moveId: 'mv_new',
          key: 'new-chart-move',
          moveVersionId: 'mv_new_v1',
          status: 'proposed',
          buildStatus: ready ? 'ready' : 'building',
        },
      }),
      getMove: async () => null,
      createMoveUse: async () => ({ id: 'mu_new_1' }),
    };
    const startInput = makeStartInput(episodeId, makeFinancePlan());

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        enqueueJob: async (name: string, payload: Record<string, unknown>) => {
          enqueuedJobs.push({ name, payload });
        },
        mediaDir: '/tmp/aio-video-test-media',
      },
      { kind: 'episode:start', episodeId, runId, threadId: runId, startInput },
    );

    const epWaiting = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(epWaiting?.status).toBe('producing'); // keeps slot, never held
    expect(
      enqueuedJobs.some((j) => j.name === 'episode:resume' && j.payload.recheck === true),
    ).toBe(true);

    // Now move becomes ready and recheck runs
    ready = true;
    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      { kind: 'episode:resume', episodeId, runId, threadId: runId, recheck: true },
    );

    const cuts = (
      await t.pool.query<{ status: string; move_use_id: string | null }>(
        `SELECT status, move_use_id FROM cuts WHERE episode_id = $1`,
        [episodeId],
      )
    ).rows;
    expect(cuts.length).toBeGreaterThan(0);
    for (const c of cuts) {
      expect(c.status).toBe('composed');
      expect(c.move_use_id).toBeTruthy();
    }
  });

  it('[REQ-video-015.S3] rejected or failed move version fails episode.material.moves naming the move key', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_15_s3',
      runId: 'run_vp_15_s3',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });

    let useCalls = 0;
    const rejectedPlaybook: PlaybookPort = {
      resolveSceneNeed: async () => ({
        outcome: 'pulled',
        move: {
          moveId: 'mv_rej',
          key: 'margin-squeeze',
          moveVersionId: 'mv_rej_v1',
          status: 'rejected',
          buildStatus: 'failed',
        },
      }),
      getMove: async () => null,
      createMoveUse: async () => {
        useCalls += 1;
        return { id: 'mu_never' };
      },
    };

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort: rejectedPlaybook,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    const ep = (
      await t.pool.query<{ status: string; failed_task: string | null; failed_error: string | null }>(
        `SELECT status, failed_task, failed_error FROM episodes WHERE id = $1`,
        [episodeId],
      )
    ).rows[0];
    expect(ep?.status).toBe('failed');
    expect(ep?.failed_task).toBe('episode.material.moves');
    expect(ep?.failed_error ?? '').toContain('margin-squeeze');
    expect(useCalls).toBe(0);
  });

  it('[REQ-video-017.S1] draft rendered with FakeRenderer and audited within 1 frame of narration', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_17_s1',
      runId: 'run_vp_17_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort } = await makeReadyPlaybookPort();
    const baseRenderer = new FakeRenderer({ mediaDir: '/tmp/aio-video-test-media' });
    let capturedProps: { cuts?: unknown[] } | null = null;
    const spyRenderer: VideoRendererPort = {
      renderDraft: async (props, outPath) => {
        capturedProps = props as { cuts?: unknown[] };
        return baseRenderer.renderDraft(props, outPath);
      },
    };

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        rendererPort: spyRenderer,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, makeFinancePlan()),
      },
    );

    // Graph must pass composed cuts to the draft renderer (D9)
    expect((capturedProps as { cuts?: unknown[] } | null)?.cuts?.length ?? 0).toBeGreaterThan(0);

    const videoOut = (
      await t.pool.query<{ content: { draft?: { path: string; durationSec: number } }; review_run: { passed: boolean } }>(
        `SELECT content, review_run FROM episode_outputs WHERE episode_id = $1 AND kind = 'video'`,
        [episodeId],
      )
    ).rows[0];
    expect(videoOut?.content?.draft?.path).toBe(`/media/episodes/${episodeId}/draft.mp4`);
    expect(videoOut?.review_run?.passed).toBe(true);

    // Negative check: measureVideo rejects a draft differing by > 1 frame
    expect(
      measureVideo({
        narrationDurationSec: 2.2,
        draftDurationSec: 3.0,
        cuts: [{ status: 'composed', moveUseId: 'mu_1' }],
      }).passed,
    ).toBe(false);

    // Verify shared pure composition builder computes 30fps frame ranges
    const compProps = buildEpisodeCompositionProps({
      chapters: [
        {
          order: 1,
          audioRef: '/media/episodes/ep_1/chapter-1.wav',
          durationSec: 2.2,
          words: [{ text: 'Hello', startSec: 0, endSec: 0.4 }],
        },
      ],
      cuts: [
        {
          cutId: 'cut_1',
          startSec: 0,
          endSec: 1.2,
          version: { slots: [], variants: ['default'], beats: [] },
          use: { variant: 'default', fills: [], anchors: [] },
        },
        {
          cutId: 'cut_2',
          startSec: 1.2,
          endSec: 2.2,
          version: { slots: [], variants: ['default'], beats: [] },
          use: { variant: 'default', fills: [], anchors: [] },
        },
      ],
    });
    expect(compProps.durationInFrames).toBe(66);
    expect(compProps.cuts.map((c) => [c.startFrame, c.durationFrames])).toEqual([
      [0, 36],
      [36, 30],
    ]);
  });

  it('[REQ-video-017.S2] owner approval of Video on held assembly step finishes episode without upload', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_vp_17_s2',
      runId: 'run_vp_17_s2',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const { port: playbookPort } = await makeReadyPlaybookPort();
    const plan = makeFinancePlan({ ownerSteps: ['assembly'] });

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: makeStartInput(episodeId, plan),
      },
    );

    const epHeld = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(epHeld?.status).toBe('held');

    // Owner approves Video and resumed run executes finish
    await t.pool.query(
      `UPDATE episode_outputs SET status = 'approved', approved_by = 'owner' WHERE episode_id = $1 AND kind = 'video'`,
      [episodeId],
    );
    await t.pool.query(`UPDATE episodes SET status = 'producing' WHERE id = $1`, [episodeId]);

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort,
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        mediaDir: '/tmp/aio-video-test-media',
      },
      { kind: 'episode:resume', episodeId, runId, threadId: runId, approved: true },
    );

    const epDone = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    const stepDone = (
      await t.pool.query<{ state: string }>(
        `SELECT state FROM episode_steps WHERE episode_id = $1 AND step = 'assembly'`,
        [episodeId],
      )
    ).rows[0];
    const runDone = (
      await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId])
    ).rows[0];
    expect(epDone?.status).toBe('done');
    expect(stepDone?.state).toBe('done');
    expect(runDone?.status).toBe('completed');
  });
});
