import {
  FakeEpisodeWriterModel,
  FakeRenderer,
  FakeTts,
  createPostgresCheckpointer,
  defaultChecklistForKind,
  type PlaybookPort,
} from '@aio/domain-agent';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';
import { loadWorkerVideoModules, seedVideoBaseInPg } from './testing/video-harness.js';

/**
 * The `episode_steps` state table (specs/changes/video/design.md → EpisodeStep): `running` becomes
 * `done` when the step "passes its gate", so a finished episode shows every finished step as Done
 * instead of leaving the earlier ones Running (REQ-video-018 M1 renders exactly these rows).
 *
 * Only `markDone` (the `finish` node) writes `done` today, and it writes it for `assembly` alone,
 * so `investigation`, `script` and `material` stay `running` on an episode that reached `done`.
 */

let t: WorkerTestDatabase;
let managedCp: ReturnType<typeof createPostgresCheckpointer>;
const MEDIA_DIR = '/tmp/aio-video-step-rows-media';

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  const dbRes = await t.pool.query<{ db: string }>('SELECT current_database() AS db');
  managedCp = createPostgresCheckpointer(
    `postgresql://app:app@127.0.0.1:15432/${dbRes.rows[0]!.db}`,
    'langgraph',
  );
  await managedCp.setup();
}, 60_000);

afterAll(async () => {
  await managedCp?.close();
  await t?.close();
});

/** A full-vibe plan: every output is agent-approved, so no step pauses at an owner gate. */
function fullVibePlan() {
  return {
    types: [
      { id: 'ot_research', name: 'Research', kind: 'fact-sheet', step: 'investigation', brief: '', checklist: defaultChecklistForKind('fact-sheet'), approver: 'agent' as const },
      { id: 'ot_script', name: 'Script', kind: 'script', step: 'script', brief: '', checklist: defaultChecklistForKind('script'), approver: 'agent' as const },
      { id: 'ot_vo', name: 'Voice-over', kind: 'voice-over', step: 'script', brief: '', checklist: defaultChecklistForKind('voice-over'), approver: 'agent' as const },
      { id: 'ot_shots', name: 'Shot list', kind: 'shot-list', step: 'script', brief: '', checklist: defaultChecklistForKind('shot-list'), approver: 'agent' as const },
      { id: 'ot_moves', name: 'Moves', kind: 'moves', step: 'material', brief: '', checklist: defaultChecklistForKind('moves'), approver: 'agent' as const },
      { id: 'ot_renders', name: 'Cut renders', kind: 'cut-renders', step: 'material', brief: '', checklist: defaultChecklistForKind('cut-renders'), approver: 'agent' as const },
      { id: 'ot_video', name: 'Video', kind: 'video', step: 'assembly', brief: '', checklist: defaultChecklistForKind('video'), approver: 'agent' as const },
    ],
    salvage: 'ai' as const,
  };
}

async function readyPlaybookPort(): Promise<PlaybookPort> {
  await t.pool.query(
    `INSERT INTO playbook_moves (id, key, name) VALUES ('mv_step_rows', 'annex-figure', 'Annex Figure')
     ON CONFLICT (id) DO NOTHING`,
  );
  await t.pool.query(
    `INSERT INTO playbook_move_versions (id, move_id, version_number, status, build_status, intent, evidence_types)
     VALUES ('mv_step_rows_v1', 'mv_step_rows', 1, 'approved', 'ready', 'visual proof', '["magnitude"]'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
  );
  let seq = 0;
  return {
    resolveSceneNeed: async () => ({
      outcome: 'pulled',
      move: {
        moveId: 'mv_step_rows',
        moveVersionId: 'mv_step_rows_v1',
        key: 'annex-figure',
        status: 'approved',
        buildStatus: 'ready',
      },
    }),
    getMove: async () => null,
    createMoveUse: async (input) => {
      seq += 1;
      const id = `mu_step_rows_${seq}`;
      await t.pool.query(
        `INSERT INTO playbook_move_uses (id, move_version_id, episode_id, cut_ref, variant, fills, anchors)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb) ON CONFLICT (id) DO NOTHING`,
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
}

describe('episode step rows (REQ-video-003 M1, REQ-video-018 M1)', () => {
  it('[REQ-video-003.S1] [REQ-video-018.S1] every step row is done once its step finishes on a full-vibe run', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_step_rows_done',
      runId: 'run_step_rows_done',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const plan = fullVibePlan();

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort: await readyPlaybookPort(),
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        ttsPort: new FakeTts({ mediaDir: MEDIA_DIR }),
        rendererPort: new FakeRenderer({ mediaDir: MEDIA_DIR }),
        mediaDir: MEDIA_DIR,
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: {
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
          outputPlan: plan,
          maxRounds: 3,
        },
      },
    );

    const episode = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(episode?.status).toBe('done');

    const rows = (
      await t.pool.query<{ step: string; state: string; finished_at: Date | null }>(
        `SELECT step, state, finished_at FROM episode_steps WHERE episode_id = $1 ORDER BY step`,
        [episodeId],
      )
    ).rows;
    // Every finished step reports Done, never Running: the page shows these rows as the episode's
    // progress (REQ-video-018 M1), and a finished episode with a Running step is a lie.
    expect(rows.map((row) => `${row.step}:${row.state}`)).toEqual([
      'assembly:done',
      'investigation:done',
      'material:done',
      'script:done',
    ]);
    expect(rows.every((row) => row.finished_at !== null)).toBe(true);
  });

  it('[REQ-video-005.S1] a held step is done once the owner releases its gate and the run finishes', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_step_rows_held',
      runId: 'run_step_rows_held',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const plan = fullVibePlan();
    // The owner reviews `investigation`: the step pauses at its gate, then finishes on resume.
    const ownerPlan = {
      ...plan,
      types: plan.types.map((type) =>
        type.kind === 'fact-sheet' ? { ...type, approver: 'owner' as const } : type,
      ),
    };

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort: await readyPlaybookPort(),
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        ttsPort: new FakeTts({ mediaDir: MEDIA_DIR }),
        rendererPort: new FakeRenderer({ mediaDir: MEDIA_DIR }),
        mediaDir: MEDIA_DIR,
      },
      {
        kind: 'episode:start',
        episodeId,
        runId,
        threadId: runId,
        startInput: {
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
          outputPlan: ownerPlan,
          maxRounds: 3,
        },
      },
    );

    const held = (
      await t.pool.query<{ state: string }>(
        `SELECT state FROM episode_steps WHERE episode_id = $1 AND step = 'investigation'`,
        [episodeId],
      )
    ).rows[0];
    expect(held?.state).toBe('held');

    // The owner approves Research: the episode returns to `producing` on the same run and resumes.
    await t.pool.query(
      `UPDATE episode_outputs SET status = 'approved', approved_by = 'owner'
        WHERE episode_id = $1 AND kind = 'fact-sheet'`,
      [episodeId],
    );
    await t.pool.query(`UPDATE episodes SET status = 'producing' WHERE id = $1`, [episodeId]);

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort: await readyPlaybookPort(),
        modelPort: new FakeEpisodeWriterModel({ failRound1: false }),
        ttsPort: new FakeTts({ mediaDir: MEDIA_DIR }),
        rendererPort: new FakeRenderer({ mediaDir: MEDIA_DIR }),
        mediaDir: MEDIA_DIR,
      },
      { kind: 'episode:resume', episodeId, runId, threadId: runId, approved: true },
    );

    const episode = (
      await t.pool.query<{ status: string }>(`SELECT status FROM episodes WHERE id = $1`, [episodeId])
    ).rows[0];
    expect(episode?.status).toBe('done');
    const rows = (
      await t.pool.query<{ step: string; state: string }>(
        `SELECT step, state FROM episode_steps WHERE episode_id = $1 ORDER BY step`,
        [episodeId],
      )
    ).rows;
    expect(rows.map((row) => `${row.step}:${row.state}`)).toEqual([
      'assembly:done',
      'investigation:done',
      'material:done',
      'script:done',
    ]);
  });
});
