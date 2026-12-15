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
 * A plan shaped exactly like the finance preset the API seeds (`presets.ts`): the same 14 output
 * types in the same order, each carrying only its kind's default checklist and no hand-written
 * one. A preset episode therefore has to pass every checklist through the kind default the spec
 * names (REQ-video-004 M1) — an empty default leaves nothing to tick, so the deterministic review
 * can never pass and the episode stops at that output (`episode.script.document` for the preset's
 * `Disclaimer`).
 *
 * Nothing here seeds a checklist on any output: the plan is the preset's own data.
 */

let t: WorkerTestDatabase;
let managedCp: ReturnType<typeof createPostgresCheckpointer>;
const MEDIA_DIR = '/tmp/aio-video-preset-media';

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  const dbRes = await t.pool.query<{ db: string }>('SELECT current_database() AS db');
  const dbName = dbRes.rows[0]!.db;
  managedCp = createPostgresCheckpointer(`postgresql://app:app@127.0.0.1:15432/${dbName}`, 'langgraph');
  await managedCp.setup();
}, 60_000);

afterAll(async () => {
  await managedCp?.close();
  await t?.close();
});

interface PresetType {
  id: string;
  name: string;
  kind: string;
  step: string;
  brief: string;
  approver: 'owner' | 'agent';
}

/** The finance preset's 14 types, in the order `presets.ts` lists them. */
const FINANCE_PRESET_TYPES: readonly PresetType[] = [
  { id: 'ot_series_plan', name: 'Series plan', kind: 'series-plan', step: 'topic', brief: 'Outline the arc.', approver: 'owner' },
  { id: 'ot_research', name: 'Research', kind: 'fact-sheet', step: 'investigation', brief: 'Verify the numbers.', approver: 'owner' },
  { id: 'ot_clippings', name: 'Clippings', kind: 'clippings', step: 'investigation', brief: 'Collect excerpts.', approver: 'agent' },
  { id: 'ot_script', name: 'Script', kind: 'script', step: 'script', brief: 'Write the narration.', approver: 'owner' },
  { id: 'ot_disclaimer', name: 'Disclaimer', kind: 'document', step: 'script', brief: 'Informational-only disclaimer.', approver: 'agent' },
  { id: 'ot_vo', name: 'Voice-over', kind: 'voice-over', step: 'script', brief: 'Narrate the script.', approver: 'agent' },
  { id: 'ot_shots', name: 'Shot list', kind: 'shot-list', step: 'script', brief: 'Storyboard the cuts.', approver: 'agent' },
  { id: 'ot_moves', name: 'Moves', kind: 'moves', step: 'material', brief: 'Design the motion graphics.', approver: 'owner' },
  { id: 'ot_renders', name: 'Cut renders', kind: 'cut-renders', step: 'material', brief: 'Render the cuts.', approver: 'agent' },
  { id: 'ot_video', name: 'Video', kind: 'video', step: 'assembly', brief: 'Assemble the master.', approver: 'owner' },
  { id: 'ot_package', name: 'Package', kind: 'package', step: 'assembly', brief: 'Draft the package.', approver: 'agent' },
  { id: 'ot_thumb_a', name: 'Thumbnail A', kind: 'thumbnail', step: 'assembly', brief: 'Primary thumbnail.', approver: 'agent' },
  { id: 'ot_thumb_b', name: 'Thumbnail B', kind: 'thumbnail', step: 'assembly', brief: 'Alternative thumbnail.', approver: 'agent' },
  { id: 'ot_shorts', name: 'Shorts', kind: 'shorts', step: 'assembly', brief: 'Cut the shorts.', approver: 'agent' },
];

/**
 * The plan the preset seeds: every type's checklist is its kind's default, exactly as
 * `financePresetPlan` copies `getOutputKindMetadata(kind).defaultChecklist`. `ownerKinds` mirrors
 * the owner choosing step review modes; it never touches a checklist.
 */
function presetPlan(ownerKinds: readonly string[] = []) {
  return {
    types: FINANCE_PRESET_TYPES.filter((type) => type.kind !== 'series-plan').map((type) => ({
      id: type.id,
      name: type.name,
      kind: type.kind,
      step: type.step,
      brief: type.brief,
      checklist: defaultChecklistForKind(type.kind),
      approver: ownerKinds.includes(type.kind) ? ('owner' as const) : ('agent' as const),
    })),
    salvage: 'ai' as const,
  };
}

async function readyPlaybookPort(): Promise<PlaybookPort> {
  await t.pool.query(
    `INSERT INTO playbook_moves (id, key, name) VALUES ('mv_preset', 'annex-figure', 'Annex Figure')
     ON CONFLICT (id) DO NOTHING`,
  );
  await t.pool.query(
    `INSERT INTO playbook_move_versions (id, move_id, version_number, status, build_status, intent, evidence_types)
     VALUES ('mv_preset_v1', 'mv_preset', 1, 'approved', 'ready', 'visual proof', '["magnitude"]'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
  );
  let seq = 0;
  return {
    resolveSceneNeed: async () => ({
      outcome: 'pulled',
      move: {
        moveId: 'mv_preset',
        moveVersionId: 'mv_preset_v1',
        key: 'annex-figure',
        status: 'approved',
        buildStatus: 'ready',
      },
    }),
    getMove: async () => null,
    createMoveUse: async (input) => {
      seq += 1;
      const id = `mu_preset_${input.episodeId}_${seq}`;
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
}

function startInput(episodeId: string, plan: ReturnType<typeof presetPlan>) {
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
    outputPlan: plan,
    maxRounds: 3,
  };
}

describe('episode-production on the finance preset plan (REQ-video-004 M1)', () => {
  it('[REQ-video-004.S1] a preset episode with no hand-seeded checklist passes script and reaches material', async () => {
    const worker = await loadWorkerVideoModules();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_preset_04_s1',
      runId: 'run_preset_04_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const plan = presetPlan();
    // The plan is the preset's own: the Disclaimer carries only the document kind's default.
    expect(plan.types.find((type) => type.kind === 'document')?.checklist).toEqual(
      defaultChecklistForKind('document'),
    );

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
      { kind: 'episode:start', episodeId, runId, threadId: runId, startInput: startInput(episodeId, plan) },
    );

    const episode = (
      await t.pool.query<{ status: string; failed_task: string | null; checklist_exhausted: boolean }>(
        `SELECT status, failed_task, checklist_exhausted FROM episodes WHERE id = $1`,
        [episodeId],
      )
    ).rows[0];
    // The Disclaimer is a built `document` output, so its checklist must pass: an empty one leaves
    // nothing to tick and stops the episode at `episode.script.document` before `material` runs.
    expect(episode).toEqual({ status: 'done', failed_task: null, checklist_exhausted: false });

    const outputs = (
      await t.pool.query<{ step: string; kind: string; status: string; checklist: string[] }>(
        `SELECT step, kind, status, checklist FROM episode_outputs WHERE episode_id = $1`,
        [episodeId],
      )
    ).rows;
    const disclaimer = outputs.find((output) => output.kind === 'document');
    expect(disclaimer?.status).toBe('approved');
    expect(disclaimer?.checklist.length).toBeGreaterThan(0);
    // Steps run in order and each passes, up to the last one (REQ-video-003 M1).
    const steps = (
      await t.pool.query<{ step: string; state: string }>(
        `SELECT step, state FROM episode_steps WHERE episode_id = $1 ORDER BY step`,
        [episodeId],
      )
    ).rows;
    expect(steps.filter((step) => step.state === 'done').map((step) => step.step).sort()).toEqual([
      'assembly',
      'investigation',
      'material',
      'script',
    ]);
  });
});
