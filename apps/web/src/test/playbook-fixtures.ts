import type { MoveCard, MoveDetail, MoveUse, MoveVersionDetail } from '@aio/contract';
import {
  makeDefaultMoveCard,
  makeDefaultMoveDetail,
  makeDefaultMoveUse,
  makeDefaultMoveVersionDetail,
} from './mock-api';

/**
 * Shared UT/Storybook Playbook profiles (`specs/changes/playbook/test-list.md` § Shared data profiles).
 * Mirrors `apps/web/e2e/support/playbook-profiles.ts` conventions for `nominal`, `boundary`, and `stress`.
 */

export interface PlaybookProfileFixtures {
  cards: MoveCard[];
  move: MoveDetail;
  usesByVersion: Record<string, MoveUse[]>;
}

const STRESS_LONG_URL = `https://example.com/archive/${'segment-'.repeat(28)}end`;
export const STRESS_MOVE_NAME =
  'Quarterly Revenue Inflection Callout With Multi-Beat Document Anchor And Extended Typography Boundary Label For Studio Desk'; // 120 chars

export const STRESS_INTENT =
  `${'Explain the structural mechanism behind a filing number without cluttering the frame. '.repeat(3)}See ${STRESS_LONG_URL} for reference.`.slice(
    0,
    500,
  );

export function makeNominalPlaybookFixtures(): PlaybookProfileFixtures {
  const v1Approved = makeDefaultMoveVersionDetail({
    id: 'mv_nom_1',
    moveId: 'move_1',
    versionNumber: 1,
    status: 'approved',
    buildStatus: 'ready',
    reviewRun: {
      passed: true,
      rounds: [
        {
          round: 1,
          allPassed: true,
          checks: [
            {
              criterion:
                'Move name, intent, and slots are general and contain no episode, company, or specific number',
              passed: true,
              note: 'General and reusable',
            },
            {
              criterion: 'Timing and hold durations fit the target beat',
              passed: true,
              note: 'Balanced pacing',
            },
            {
              criterion: 'Required slots match declared material kinds',
              passed: true,
              note: 'Figure + phrase match',
            },
            {
              criterion: 'Sample fills stay within slot maxChars',
              passed: true,
              note: 'All fills within limit',
            },
          ],
        },
      ],
    },
  });

  const v2ProposedReady = makeDefaultMoveVersionDetail({
    id: 'mv_nom_2',
    moveId: 'move_2',
    versionNumber: 2,
    status: 'proposed',
    buildStatus: 'ready',
    intent: 'Trace how an operational mechanism converts input cost into margin.',
    evidenceTypes: ['mechanism'],
    carries: 'text',
    family: 'illustration',
    notes: 'Added compact variant for tight cuts',
  });

  const v1ProposedIdle = makeDefaultMoveVersionDetail({
    id: 'mv_nom_3',
    moveId: 'move_3',
    versionNumber: 1,
    status: 'proposed',
    buildStatus: 'idle',
    intent: 'Frame the macro context before the first filing figure lands.',
    evidenceTypes: ['context'],
    sample: null,
    reviewRun: null,
    activeRunId: null,
  });

  return {
    cards: [
      makeDefaultMoveCard({
        moveId: 'move_1',
        versionId: v1Approved.id,
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        status: 'approved',
        buildStatus: 'ready',
      }),
      makeDefaultMoveCard({
        moveId: 'move_2',
        versionId: v2ProposedReady.id,
        key: 'mechanism-flow',
        name: 'Mechanism Flow',
        versionNumber: 2,
        status: 'proposed',
        buildStatus: 'ready',
        evidenceTypes: ['mechanism'],
        carries: 'text',
        family: 'illustration',
      }),
      makeDefaultMoveCard({
        moveId: 'move_3',
        versionId: v1ProposedIdle.id,
        key: 'context-frame',
        name: 'Context Frame',
        versionNumber: 1,
        status: 'proposed',
        buildStatus: 'idle',
        evidenceTypes: ['context'],
      }),
    ],
    move: makeDefaultMoveDetail({
      id: 'move_1',
      key: 'number-lands',
      name: 'Number Lands',
      activeVersionId: v1Approved.id,
      versions: [v1Approved],
    }),
    usesByVersion: {
      [v1Approved.id]: [
        makeDefaultMoveUse({
          id: 'mu_nom_1',
          moveVersionId: v1Approved.id,
          cutRef: 'cut_01',
          variant: 'compact',
        }),
      ],
    },
  };
}

export function makeBoundaryPlaybookFixtures(): PlaybookProfileFixtures {
  const v1Rejected: MoveVersionDetail = makeDefaultMoveVersionDetail({
    id: 'mv_bnd_1',
    moveId: 'move_bnd',
    versionNumber: 1,
    status: 'rejected',
    buildStatus: 'idle',
    intent: 'A',
    useWhen: '',
    avoidWhen: '',
    slots: [],
    beats: [{ name: 'b', anchor: 'none', timing: 'fast', holdSec: 0.5 }],
    sample: null,
    reviewRun: {
      passed: false,
      rounds: [
        {
          round: 1,
          allPassed: false,
          checks: [
            {
              criterion: 'Check one',
              passed: false,
              note: 'Missing detail',
            },
          ],
        },
      ],
    },
    activeRunId: null,
  });

  return {
    cards: [],
    move: makeDefaultMoveDetail({
      id: 'move_bnd',
      key: 'a',
      name: 'A',
      activeVersionId: null,
      versions: [v1Rejected],
    }),
    usesByVersion: {
      [v1Rejected.id]: [],
    },
  };
}

export function makeStressPlaybookFixtures(): PlaybookProfileFixtures {
  const slots = Array.from({ length: 6 }, (_, i) => ({
    name: `slot_${i + 1}`,
    material: (['figure', 'phrase', 'headline', 'series', 'filing-excerpt', 'figure'] as const)[i]!,
    maxChars: i % 2 === 0 ? 48 : null,
    required: i < 3,
  }));

  const beats = Array.from({ length: 6 }, (_, i) => ({
    name: `beat_${i + 1}`,
    anchor: (i === 0 ? 'number-spoken' : 'none') as 'number-spoken' | 'none',
    timing: (['fast', 'moderate', 'slow'] as const)[i % 3]!,
    holdSec: 1.0 + i * 0.25,
  }));

  const longCheckNote = `Check note exceeding a single line to verify FadeClamp/row expansion without inner scrollbars: ${'detail-token-'.repeat(22)}`;

  const rounds = [1, 2, 3].map((round) => ({
    round,
    allPassed: round === 3,
    checks: Array.from({ length: 6 }, (_, c) => ({
      criterion: `Criterion ${round}.${c + 1} verifying layout stability, slot constraints, and deterministic beat timing`,
      passed: round === 3 || c < 4,
      note: c === 0 ? longCheckNote : `Round ${round} check ${c + 1} note`,
    })),
  }));

  const versions: MoveVersionDetail[] = [
    makeDefaultMoveVersionDetail({
      id: 'mv_str_5',
      moveId: 'move_stress',
      versionNumber: 5,
      status: 'proposed',
      buildStatus: 'building',
      intent: STRESS_INTENT,
      evidenceTypes: ['source-proof', 'mechanism', 'magnitude', 'consequence', 'context'],
      useWhen: `${'Use when the narration highlights a primary filing inflection. '.repeat(6)}${STRESS_LONG_URL}`.slice(0, 500),
      avoidWhen: `${'Avoid when multiple competing metrics share the same beat. '.repeat(6)}`.slice(0, 500),
      slots,
      beats,
      reviewRun: { passed: true, rounds },
      activeRunId: 'run_stress_5',
    }),
    makeDefaultMoveVersionDetail({
      id: 'mv_str_4',
      moveId: 'move_stress',
      versionNumber: 4,
      status: 'approved',
      buildStatus: 'ready',
      intent: STRESS_INTENT,
      evidenceTypes: ['source-proof', 'mechanism', 'magnitude', 'consequence', 'context'],
      slots,
      beats,
      reviewRun: { passed: true, rounds },
      activeRunId: 'run_stress_4',
    }),
    makeDefaultMoveVersionDetail({
      id: 'mv_str_3',
      moveId: 'move_stress',
      versionNumber: 3,
      status: 'rejected',
      buildStatus: 'idle',
      slots,
      beats,
      reviewRun: null,
      activeRunId: null,
    }),
    makeDefaultMoveVersionDetail({
      id: 'mv_str_2',
      moveId: 'move_stress',
      versionNumber: 2,
      status: 'proposed',
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Checklist exhausted after 3 rounds',
      slots,
      beats,
      reviewRun: {
        passed: false,
        rounds: rounds.map((r) => ({ ...r, allPassed: false })),
      },
      activeRunId: 'run_stress_2',
    }),
    makeDefaultMoveVersionDetail({
      id: 'mv_str_1',
      moveId: 'move_stress',
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      slots,
      beats,
      sample: null,
      reviewRun: null,
      activeRunId: null,
    }),
  ];

  const cards: MoveCard[] = Array.from({ length: 12 }, (_, i) =>
    makeDefaultMoveCard({
      moveId: `move_stress_${i + 1}`,
      versionId: `mv_stress_card_${i + 1}`,
      key: `stress-move-${i + 1}`,
      name: i === 0 ? STRESS_MOVE_NAME : `Stress Move Number ${i + 1}`,
      versionNumber: i + 1,
      status: i % 2 === 0 ? 'approved' : 'proposed',
      buildStatus: i % 2 === 0 ? 'ready' : 'idle',
      evidenceTypes: ['source-proof', 'mechanism', 'magnitude', 'consequence', 'context'],
      slots,
      beats,
    }),
  );

  const stressUses: MoveUse[] = Array.from({ length: 6 }, (_, i) =>
    makeDefaultMoveUse({
      id: `mu_str_${i + 1}`,
      moveVersionId: 'mv_str_4',
      cutRef: `cut_stress_${String(i + 1).padStart(2, '0')}_long_reference_token`,
      variant: i % 2 === 0 ? 'default' : 'compact',
      fills: [
        {
          slot: 'slot_1',
          kind: 'figure',
          text: `$${i + 1}42.${i}M (${'long-fill-'.repeat(6)}end)`,
          refs: [`F${i + 1}`],
        },
        {
          slot: 'slot_2',
          kind: 'phrase',
          text: `Long fill summary phrase for cut ${i + 1} verifying single-line truncation and expansion`,
          refs: [],
        },
      ],
    }),
  );

  return {
    cards,
    move: makeDefaultMoveDetail({
      id: 'move_stress',
      key: 'quarterly-revenue-inflection-callout',
      name: STRESS_MOVE_NAME,
      activeVersionId: 'mv_str_4',
      versions,
    }),
    usesByVersion: {
      mv_str_4: stressUses,
    },
  };
}
