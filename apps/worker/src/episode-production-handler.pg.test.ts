import {
  FakeEpisodeWriterModel,
  FakeRenderer,
  FakeTts,
  createPostgresCheckpointer,
  defaultChecklistForKind,
  type PlaybookPort,
  type ResolvedMove,
} from '@aio/domain-agent';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';
import { loadWorkerVideoModules, seedVideoBaseInPg } from './testing/video-harness.js';

/**
 * `handleEpisodeProductionJob` against Postgres: full pipeline runs on a real database, one
 * describe per behaviour. Each describe owns its throwaway database, its checkpointer and its
 * media directory (set up and torn down inside the describe), so neither run sees the other's rows.
 */

// --- REQ-video-004 M1: the finance preset plan ---------------------------------------------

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

// --- REQ-video-015 M1: a pulled move with an anchored beat ---------------------------------

/**
 * REQ-video-015 M1: when `resolveSceneNeed` pulls a ready move, `episode.material.moves` records a
 * `MoveUse` (`moveVersionId`, `cutRef`, `episodeId`, `variant`, `fills`, `anchors`) and composes the
 * cut. A pulled version may anchor a beat to a spoken word (`anchor: "number-spoken"`, `"subject-word"`,
 * `"clause-start"`); the Playbook's own `createMoveUse` refuses a version whose anchored beat has no
 * anchor in the request (`REQ-playbook-004 M2`: "every beat with `anchor !== 'none'` has an anchor").
 * The shot list does not put anchors on every scene need, so `episode.material.moves` has to pass the
 * word anchors it does have — the cut's own ones, plus one inside the cut for each beat of the
 * pulled version that the scene need did not cover — or a pulled move with an anchored beat can
 * never compose and the episode fails at `episode.material.moves`.
 *
 * The double below carries the Playbook's own rule, so a request the real API would refuse fails
 * here too (docs/testing-guide.md §8: port-faithful semantics and the same domain errors).
 */

function plan() {
  const type = (
    id: string,
    name: string,
    kind: string,
    step: string,
    approver: 'owner' | 'agent' = 'agent',
  ) => ({ id, name, kind, step, brief: '', checklist: defaultChecklistForKind(kind), approver });
  return {
    types: [
      type('ot_research', 'Research', 'fact-sheet', 'investigation'),
      type('ot_script', 'Script', 'script', 'script'),
      type('ot_vo', 'Voice-over', 'voice-over', 'script'),
      type('ot_shots', 'Shot list', 'shot-list', 'script'),
      type('ot_moves', 'Moves', 'moves', 'material'),
      type('ot_renders', 'Cut renders', 'cut-renders', 'material'),
      type('ot_video', 'Video', 'video', 'assembly'),
    ],
    salvage: 'ai' as const,
  };
}

/** The pulled version: ready and approved, with one beat anchored to a spoken word. */
const ANCHORED_MOVE: ResolvedMove = {
  moveId: 'mv_anchored',
  moveVersionId: 'mv_anchored_v1',
  key: 'number-lands',
  status: 'approved',
  buildStatus: 'ready',
  slots: [{ name: 'value', material: 'figure', maxChars: 24, required: false }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
};

interface RecordedUse {
  moveVersionId: string;
  cutRef: string;
  anchors: Array<{ beat: string; wordIndex: number }>;
}

describe('episode.material.moves with a pulled anchored move (REQ-video-015 M1)', () => {
  let t: WorkerTestDatabase;
  let managedCp: ReturnType<typeof createPostgresCheckpointer>;
  const MEDIA_DIR = '/tmp/aio-video-anchors-media';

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

  /**
   * A pulled-move port that refuses what the API refuses (`assertCanCreateMoveUse`): every beat of
   * the version whose `anchor !== 'none'` must have an anchor, every anchor must name a known beat,
   * and a word index must be a non-negative integer.
   */
  function anchoredPlaybookPort(uses: RecordedUse[]): PlaybookPort {
    return {
      resolveSceneNeed: async () => ({ outcome: 'pulled', move: ANCHORED_MOVE }),
      getMove: async () => ANCHORED_MOVE,
      createMoveUse: async (input) => {
        const beats = ANCHORED_MOVE.beats ?? [];
        const anchored = new Set<string>();
        for (const anchor of input.anchors) {
          if (!beats.some((beat) => beat.name === anchor.beat)) {
            throw new Error(`Unknown beat "${anchor.beat}" in anchors`);
          }
          if (!Number.isInteger(anchor.wordIndex) || anchor.wordIndex < 0) {
            throw new Error(`Beat "${anchor.beat}" wordIndex must be a non-negative integer`);
          }
          anchored.add(anchor.beat);
        }
        for (const beat of beats) {
          if (beat.anchor !== 'none' && !anchored.has(beat.name)) {
            throw new Error(`Anchored beat "${beat.name}" is missing a word anchor`);
          }
        }
        uses.push({
          moveVersionId: input.moveVersionId,
          cutRef: input.cutRef,
          anchors: input.anchors,
        });
        const id = `mu_anchored_${uses.length}`;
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

  async function seedReadyCatalogue(): Promise<void> {
    await t.pool.query(
      `INSERT INTO playbook_moves (id, key, name) VALUES ('mv_anchored', 'number-lands', 'Number Lands')
       ON CONFLICT (id) DO NOTHING`,
    );
    await t.pool.query(
      `INSERT INTO playbook_move_versions (id, move_id, version_number, status, build_status, intent, evidence_types)
       VALUES ('mv_anchored_v1', 'mv_anchored', 1, 'approved', 'ready', 'visual proof', '["magnitude"]'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
    );
  }

  it('[REQ-video-015.S1] a pulled move whose beat anchors to a spoken word composes every cut', async () => {
    const worker = await loadWorkerVideoModules();
    await seedReadyCatalogue();
    const { episodeId, runId } = await seedVideoBaseInPg(t.pool, {
      episodeId: 'ep_anchors_15_s1',
      runId: 'run_anchors_15_s1',
      episodeStatus: 'producing',
      runStatus: 'queued',
    });
    const uses: RecordedUse[] = [];

    await worker.handleEpisodeProductionJob(
      {
        pool: t.pool,
        checkpointer: managedCp.checkpointer,
        playbookPort: anchoredPlaybookPort(uses),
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
          outputPlan: plan(),
          maxRounds: 3,
        },
      },
    );

    const episode = (
      await t.pool.query<{ status: string; failed_task: string | null; failed_error: string | null }>(
        `SELECT status, failed_task, failed_error FROM episodes WHERE id = $1`,
        [episodeId],
      )
    ).rows[0];
    // A ready move is usable whatever its beats anchor to, so the episode is never failed at
    // `episode.material.moves` by a missing anchor (REQ-video-015 M1).
    expect(episode).toEqual({ status: 'done', failed_task: null, failed_error: null });

    const cuts = (
      await t.pool.query<{ id: string; word_start: number; word_end: number; status: string; move_use_id: string | null }>(
        `SELECT id, word_start, word_end, status, move_use_id FROM cuts WHERE episode_id = $1`,
        [episodeId],
      )
    ).rows;
    expect(cuts.length).toBeGreaterThan(0);
    for (const cut of cuts) {
      expect(cut.status).toBe('composed');
      expect(cut.move_use_id).toBeTruthy();
    }

    // Every recorded use carries the pulled version's anchored beat, and its word index lies
    // inside the cut the use is for.
    expect(uses).toHaveLength(cuts.length);
    for (const use of uses) {
      const cut = cuts.find((row) => row.id === use.cutRef);
      expect(cut, `use for a cut that exists: ${use.cutRef}`).toBeDefined();
      const land = use.anchors.find((anchor) => anchor.beat === 'land');
      expect(land, `an anchor for beat "land" on ${use.cutRef}`).toBeDefined();
      expect(land!.wordIndex).toBeGreaterThanOrEqual(cut!.word_start);
      expect(land!.wordIndex).toBeLessThanOrEqual(cut!.word_end);
    }

    // The stored MoveUse rows carry those anchors too, so the composition can play them.
    const stored = (
      await t.pool.query<{ anchors: Array<{ beat: string; wordIndex: number }> }>(
        `SELECT anchors FROM playbook_move_uses WHERE episode_id = $1`,
        [episodeId],
      )
    ).rows;
    expect(stored).toHaveLength(cuts.length);
    for (const row of stored) {
      expect(row.anchors.some((anchor) => anchor.beat === 'land')).toBe(true);
    }
  });
});
