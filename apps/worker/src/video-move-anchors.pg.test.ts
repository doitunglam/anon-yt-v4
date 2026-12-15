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

describe('episode.material.moves with a pulled anchored move (REQ-video-015 M1)', () => {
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
