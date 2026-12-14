import type { APIRequestContext } from '@playwright/test';
import type { ContextSpec } from './contexts.js';
import { VIEWPORTS } from './contexts.js';
import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  apiUrl,
  createMove,
  insertVersion,
  moveBody,
  resetPlaybook,
  seedRun,
  updateVersion,
  type MoveBeatInput,
  type MoveDetailState,
  type MoveReviewRunState,
  type MoveSampleState,
  type MoveSlotInput,
  type MoveUseState,
} from './playbook.js';

/**
 * Shared Playwright data-profile fixtures and pairwise context table for the Playbook UI oracle
 * suite (`specs/changes/playbook/test-list.md`).
 *
 * Seeds real moves, versions, runs, and move uses against the slot API and throwaway Postgres DB
 * without mocking browser writes.
 */

/** Exact 120-char unbroken move name with zero digits (`MoveNameSchema` max 120, no digits). */
export const STRESS_MOVE_NAME =
  'StressMoveNameUnbrokenTokenAlphaBetaGammaDeltaEpsilonZetaEta'.repeat(2);

/** 260-char unbroken URL token to stress `FadeClamp`, reflow, and row truncation. */
export const STRESS_URL_TOKEN =
  'https://filings.example.com/archive/playbook-visual-move-specification-unbroken-reference-alpha-beta-gamma-delta-epsilon-zeta-eta-theta-iota-kappa-lambda-mu-nu-xi-omicron-pi-rho-sigma-tau-upsilon-phi-chi-psi-omega-document-payload-segment-end-verification-ok';

/** <= 500-char intent containing the 260-char unbroken URL (`MOVE_INTENT_MAX_CHARS = 500`). */
export const STRESS_INTENT =
  `Land a dense multi-source macroeconomic evidence sequence cleanly on screen while preserving full provenance across filings and reference links: ${STRESS_URL_TOKEN}`;

/** <= 500-char guidance containing the 260-char unbroken URL (`MOVE_GUIDANCE_MAX_CHARS = 500`). */
export const STRESS_GUIDANCE =
  `Use when the narration cites an auditable primary filing alongside comparative figures and the viewer needs clear source provenance: ${STRESS_URL_TOKEN}`;

/** 300-char checklist note containing an unbroken URL to test click/Enter row expansion. */
export const STRESS_CHECK_NOTE =
  `Visual spacing and typographic hierarchy verified against the primary source archive at ${STRESS_URL_TOKEN.slice(0, 180)} — requires full line wrapping on expansion without introducing an inner scrollbar.`;

export const STRESS_SLOTS: MoveSlotInput[] = [
  { name: 'headline', material: 'headline', maxChars: 80, required: true },
  { name: 'primary-figure', material: 'figure', maxChars: 24, required: true },
  { name: 'comparison-series', material: 'series', maxChars: 120, required: false },
  { name: 'filing-quote', material: 'filing-excerpt', maxChars: 200, required: true },
  { name: 'takeaway-phrase', material: 'phrase', maxChars: 90, required: false },
  { name: 'footnote-source', material: 'phrase', maxChars: null, required: false },
];

export const STRESS_BEATS: MoveBeatInput[] = [
  { name: 'enter', anchor: 'clause-start', timing: 'fast', holdSec: 0.8 },
  { name: 'frame', anchor: 'subject-word', timing: 'moderate', holdSec: 1.2 },
  { name: 'land', anchor: 'number-spoken', timing: 'fast', holdSec: 1.5 },
  { name: 'compare', anchor: 'clause-start', timing: 'moderate', holdSec: 1.4 },
  { name: 'prove', anchor: 'subject-word', timing: 'slow', holdSec: 2.0 },
  { name: 'settle', anchor: 'none', timing: 'moderate', holdSec: 1.0 },
];

export const STRESS_VARIANTS = ['default', 'compact', 'wide'];

export const STRESS_SAMPLE: MoveSampleState = {
  narrationText:
    'Quarterly operating cash flow reached four point two billion dollars as unit margins expanded across every core segment.',
  variant: 'default',
  fills: [
    { slot: 'headline', kind: 'headline', text: 'Quarterly Cash Flow Surge', refs: ['S1'] },
    { slot: 'primary-figure', kind: 'figure', text: '$4.2B', refs: ['S1'] },
    { slot: 'comparison-series', kind: 'series', text: 'Q1 $3.1B -> Q2 $3.6B -> Q3 $4.2B', refs: ['S2'] },
    {
      slot: 'filing-quote',
      kind: 'filing-excerpt',
      text: 'Operating cash flow increased 35% year over year per Form 10-Q Item 2.',
      refs: ['S1'],
    },
    { slot: 'takeaway-phrase', kind: 'phrase', text: 'Cash conversion outpaces guidance', refs: ['S2'] },
    { slot: 'footnote-source', kind: 'phrase', text: 'SEC Form 10-Q Q3', refs: ['S1'] },
  ],
  anchors: [
    { beat: 'enter', wordIndex: 0 },
    { beat: 'frame', wordIndex: 2 },
    { beat: 'land', wordIndex: 5 },
    { beat: 'compare', wordIndex: 9 },
    { beat: 'prove', wordIndex: 12 },
    { beat: 'settle', wordIndex: 15 },
  ],
};

function buildStressReviewRun(passed: boolean): MoveReviewRunState {
  const criteria = [
    'Primary figure lands on the spoken number beat without visual clutter.',
    'Filing excerpt remains legible at 12.5px minimum floor across mobile and desktop.',
    'Variant switching preserves beat duration and slot anchor alignment.',
    'Contrast meets WCAG AA in both light and dark Studio desk schemes.',
    'Long unbroken reference URLs wrap cleanly without horizontal overflow.',
    'Scene composition stays deterministic with zero dynamic code evaluation.',
  ];
  return {
    passed,
    rounds: [1, 2, 3].map((round) => ({
      round,
      allPassed: passed && round === 3,
      checks: criteria.map((criterion, idx) => ({
        criterion,
        passed: passed ? round === 3 || idx < 4 : idx < 3,
        note: idx === 0 ? STRESS_CHECK_NOTE : `Round ${round} check ${idx + 1} verified.`,
      })),
    })),
  };
}

export const STRESS_PASSED_REVIEW: MoveReviewRunState = buildStressReviewRun(true);
export const STRESS_FAILED_REVIEW: MoveReviewRunState = buildStressReviewRun(false);

export const NOMINAL_SLOTS: MoveSlotInput[] = [
  { name: 'value', material: 'figure', maxChars: 24, required: true },
  { name: 'caption', material: 'phrase', maxChars: 80, required: false },
];

export const NOMINAL_BEATS: MoveBeatInput[] = [
  { name: 'land', anchor: 'number-spoken', timing: 'fast', holdSec: 1.5 },
  { name: 'settle', anchor: 'none', timing: 'moderate', holdSec: 1.0 },
];

export const NOMINAL_SAMPLE: MoveSampleState = {
  narrationText: 'The key figure lands clearly as the caption settles below.',
  variant: 'default',
  fills: [
    { slot: 'value', kind: 'figure', text: '$4.2B', refs: ['S1'] },
    { slot: 'caption', kind: 'phrase', text: 'Annual operating cash flow', refs: ['S1'] },
  ],
  anchors: [
    { beat: 'land', wordIndex: 2 },
    { beat: 'settle', wordIndex: 7 },
  ],
};

export const NOMINAL_PASSED_REVIEW: MoveReviewRunState = {
  passed: true,
  rounds: [
    {
      round: 1,
      allPassed: true,
      checks: [
        { criterion: 'One beat carries the primary figure.', passed: true, note: 'Verified.' },
        { criterion: 'Caption stays concise under 80 characters.', passed: true, note: 'Verified.' },
        { criterion: 'Timing tokens match PLAYBOOK_DEFAULTS.', passed: true, note: 'Verified.' },
        { criterion: 'Preview renders deterministically at 30 fps.', passed: true, note: 'Verified.' },
      ],
    },
  ],
};

export async function createMoveUse(
  request: APIRequestContext,
  input: {
    moveVersionId: string;
    cutRef: string;
    variant: string;
    fills: Array<{ slot: string; kind: MoveSlotInput['material']; text: string; refs: string[] }>;
    anchors: Array<{ beat: string; wordIndex: number }>;
  },
): Promise<MoveUseState> {
  const response = await request.fetch(`${apiUrl()}/playbook/uses`, {
    method: 'POST',
    data: input,
  });
  if (!response.ok()) {
    throw new Error(`POST /playbook/uses failed: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as MoveUseState;
}

export interface PlaybookNominalSeed {
  numberLands: MoveDetailState;
  numberLandsV1Id: string;
  mechanismFlow: MoveDetailState;
  mechanismFlowV1Id: string;
  mechanismFlowV2Id: string;
  contextFrame: MoveDetailState;
  contextFrameV1Id: string;
}

/**
 * Nominal profile (`specs/changes/playbook/test-list.md`):
 * - 3 active moves:
 *   1. `Number Lands` v1 (`approved` + `ready`, 2 slots, 2 beats, 1 passing 4-check round, 1 sample, 1 MoveUse)
 *   2. `Mechanism Flow` (2 versions: v1 `approved`, v2 `proposed` + `ready` waiting for approval)
 *   3. `Context Frame` v1 (`proposed` + `idle`, no review run)
 */
export async function seedPlaybookNominalProfile(
  request: APIRequestContext,
): Promise<PlaybookNominalSeed> {
  await resetPlaybook();

  const numberLandsCreated = await createMove(
    request,
    moveBody({
      key: 'number-lands',
      name: 'Number Lands',
      intent: 'Land one defining figure cleanly on screen.',
      evidenceTypes: ['magnitude'],
      useWhen: 'A single figure carries the beat.',
      avoidWhen: 'Comparing multiple figures.',
      slots: NOMINAL_SLOTS,
      beats: NOMINAL_BEATS,
      variants: ['default', 'compact'],
    }),
  );
  const numberLandsV1Id = numberLandsCreated.move.versions[0]!.id;
  await updateVersion(numberLandsV1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: NOMINAL_SAMPLE,
    reviewRun: NOMINAL_PASSED_REVIEW,
    activeRunId: null,
  });
  await createMoveUse(request, {
    moveVersionId: numberLandsV1Id,
    cutRef: 'cut_01',
    variant: 'default',
    fills: [
      { slot: 'value', kind: 'figure', text: '$4.2B', refs: ['S1'] },
      { slot: 'caption', kind: 'phrase', text: 'Quarterly operating cash flow', refs: ['S1'] },
    ],
    anchors: NOMINAL_SAMPLE.anchors,
  });

  const mechanismCreated = await createMove(
    request,
    moveBody({
      key: 'mechanism-flow',
      name: 'Mechanism Flow',
      intent: 'Trace how one causal step drives the next outcome.',
      evidenceTypes: ['mechanism', 'consequence'],
      useWhen: 'Explaining a step-by-step transmission channel.',
      avoidWhen: 'Showing a static headline figure.',
      carries: 'graphic',
      family: 'illustration',
      slots: NOMINAL_SLOTS,
      beats: NOMINAL_BEATS,
      variants: ['default', 'compact'],
    }),
  );
  const mechanismFlowV1Id = mechanismCreated.move.versions[0]!.id;
  await updateVersion(mechanismFlowV1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: NOMINAL_SAMPLE,
    reviewRun: NOMINAL_PASSED_REVIEW,
    activeRunId: null,
  });

  const mechanismFlowV2Id = `ver_mech_v2_${Date.now()}`;
  await insertVersion({
    id: mechanismFlowV2Id,
    moveId: mechanismCreated.move.id,
    versionNumber: 2,
    intent: 'Trace how one causal step drives the next outcome with compact pacing.',
    evidenceTypes: ['mechanism', 'consequence'],
    slots: NOMINAL_SLOTS,
    beats: NOMINAL_BEATS,
    variants: ['default', 'compact'],
  });
  await updateVersion(mechanismFlowV2Id, {
    status: 'proposed',
    buildStatus: 'ready',
    sample: NOMINAL_SAMPLE,
    reviewRun: NOMINAL_PASSED_REVIEW,
    activeRunId: null,
  });

  const contextCreated = await createMove(
    request,
    moveBody({
      key: 'context-frame',
      name: 'Context Frame',
      intent: 'Frame background context before the primary evidence arrives.',
      evidenceTypes: ['context'],
      useWhen: 'Orienting viewers to the baseline setting.',
      avoidWhen: 'Delivering a punchline figure.',
      carries: 'text',
      family: 'document',
      slots: NOMINAL_SLOTS,
      beats: NOMINAL_BEATS,
      variants: ['default'],
    }),
  );
  const contextFrameV1Id = contextCreated.move.versions[0]!.id;

  return {
    numberLands: numberLandsCreated.move,
    numberLandsV1Id,
    mechanismFlow: mechanismCreated.move,
    mechanismFlowV1Id,
    mechanismFlowV2Id,
    contextFrame: contextCreated.move,
    contextFrameV1Id,
  };
}

export interface PlaybookBoundarySeed {
  minimalMove: MoveDetailState;
  minimalV1Id: string;
  rejectedVersionMove: MoveDetailState;
  rejectedV1Id: string;
  rejectedV2Id: string;
  transientFailedMove: MoveDetailState;
  transientFailedV1Id: string;
}

/**
 * Boundary profile (`specs/changes/playbook/test-list.md`):
 * - 1-char name `"A"`, `sample: null`, `reviewRun: null`, `useWhen: ""`, `avoidWhen: ""`, 0 slots, 1 beat
 * - Rejected version (`v2`) alongside a checklist-exhausted 1-check failed round (`v1`)
 * - Transient failure (`failedTask: 'playbook.move.review'`, `reviewRun: null`)
 * - 1-char `cutRef: "x"` MoveUse
 */
export async function seedPlaybookBoundaryProfile(
  request: APIRequestContext,
): Promise<PlaybookBoundarySeed> {
  await resetPlaybook();

  const minimal = await createMove(
    request,
    moveBody({
      key: 'a',
      name: 'A',
      intent: 'Minimal boundary move.',
      evidenceTypes: ['context'],
      useWhen: '',
      avoidWhen: '',
      slots: [],
      beats: [{ name: 'hold', anchor: 'none', timing: 'fast', holdSec: 0.5 }],
      variants: ['default'],
    }),
  );
  const minimalV1Id = minimal.move.versions[0]!.id;
  await createMoveUse(request, {
    moveVersionId: minimalV1Id,
    cutRef: 'x',
    variant: 'default',
    fills: [],
    anchors: [{ beat: 'hold', wordIndex: 0 }],
  });

  const rejectedMove = await createMove(
    request,
    moveBody({
      key: 'boundary-rejected',
      name: 'Boundary Rejected',
      intent: 'Boundary move with failed checklist and rejected version.',
      evidenceTypes: ['source-proof'],
      slots: [{ name: 'value', material: 'figure', maxChars: null, required: true }],
      beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.0 }],
      variants: ['default'],
    }),
  );
  const rejectedV1Id = rejectedMove.move.versions[0]!.id;
  await updateVersion(rejectedV1Id, {
    status: 'proposed',
    buildStatus: 'failed',
    sample: MOVE_SAMPLE,
    failedTask: 'playbook.move.review',
    failedError: 'Checklist did not pass after 1 round.',
    reviewRun: {
      passed: false,
      rounds: [
        {
          round: 1,
          allPassed: false,
          checks: [
            {
              criterion: 'Single check criterion for boundary failure.',
              passed: false,
              note: 'Failed boundary check note.',
            },
          ],
        },
      ],
    },
  });
  const rejectedV2Id = `ver_boundary_rej_${Date.now()}`;
  await insertVersion({
    id: rejectedV2Id,
    moveId: rejectedMove.move.id,
    versionNumber: 2,
    intent: 'Rejected version boundary.',
    evidenceTypes: ['source-proof'],
  });
  await updateVersion(rejectedV2Id, {
    status: 'rejected',
    buildStatus: 'idle',
    activeRunId: null,
  });

  const transientMove = await createMove(
    request,
    moveBody({
      key: 'boundary-transient',
      name: 'Boundary Transient',
      intent: 'Boundary move with transient failure and null reviewRun.',
      evidenceTypes: ['magnitude'],
    }),
  );
  const transientFailedV1Id = transientMove.move.versions[0]!.id;
  await updateVersion(transientFailedV1Id, {
    status: 'proposed',
    buildStatus: 'failed',
    reviewRun: null,
    failedTask: 'playbook.move.review',
    failedError: 'Model timeout',
    activeRunId: null,
  });

  return {
    minimalMove: minimal.move,
    minimalV1Id,
    rejectedVersionMove: rejectedMove.move,
    rejectedV1Id,
    rejectedV2Id,
    transientFailedMove: transientMove.move,
    transientFailedV1Id,
  };
}

export interface PlaybookStressSeed {
  primaryMove: MoveDetailState;
  v1ApprovedId: string;
  v2RejectedId: string;
  v3FailedExhaustedId: string;
  v4ReadyWaitingId: string;
  v5BuildingId: string;
  v5RunId: string;
  allMoveIds: string[];
}

const EXTRA_STRESS_MOVES: Array<{
  key: string;
  name: string;
  evidence: 'source-proof' | 'mechanism' | 'magnitude' | 'consequence' | 'context';
}> = [
  { key: 'filing-callout', name: 'Filing Callout', evidence: 'source-proof' },
  { key: 'yield-spread-arc', name: 'Yield Spread Arc', evidence: 'magnitude' },
  { key: 'causal-chain-step', name: 'Causal Chain Step', evidence: 'mechanism' },
  { key: 'balance-sheet-split', name: 'Balance Sheet Split', evidence: 'source-proof' },
  { key: 'margin-bridge', name: 'Margin Bridge', evidence: 'magnitude' },
  { key: 'downstream-ripple', name: 'Downstream Ripple', evidence: 'consequence' },
  { key: 'macro-backdrop', name: 'Macro Backdrop', evidence: 'context' },
  { key: 'headline-anchor', name: 'Headline Anchor', evidence: 'source-proof' },
  { key: 'liquidity-pulse', name: 'Liquidity Pulse', evidence: 'mechanism' },
  { key: 'risk-waterfall', name: 'Risk Waterfall', evidence: 'consequence' },
  { key: 'sector-timeline', name: 'Sector Timeline', evidence: 'context' },
];

/**
 * Stress profile (`specs/changes/playbook/test-list.md`):
 * - 12 active moves (triggers bounded `Show more` / `Show less`)
 * - 120-char unbroken move name (no digits)
 * - 500-char intent with 260-char unbroken URL
 * - 5 versions (v1 approved, v2 rejected, v3 failed checklist-exhausted, v4 ready waiting, v5 building)
 * - 6 slots + 6 beats
 * - 3 review rounds × 6 checks with 300-char notes
 * - 6 `MoveUse` rows with long fills
 */
export async function seedPlaybookStressProfile(
  request: APIRequestContext,
): Promise<PlaybookStressSeed> {
  await resetPlaybook();

  const primary = await createMove(
    request,
    moveBody({
      key: 'stress-primary-move',
      name: STRESS_MOVE_NAME,
      intent: STRESS_INTENT,
      evidenceTypes: ['source-proof', 'mechanism', 'magnitude', 'consequence', 'context'],
      useWhen: STRESS_GUIDANCE,
      avoidWhen: STRESS_GUIDANCE,
      carries: 'graphic',
      family: 'document',
      slots: STRESS_SLOTS,
      beats: STRESS_BEATS,
      variants: STRESS_VARIANTS,
    }),
  );
  const v1ApprovedId = primary.move.versions[0]!.id;
  await updateVersion(v1ApprovedId, {
    status: 'approved',
    buildStatus: 'ready',
    sample: STRESS_SAMPLE,
    reviewRun: STRESS_PASSED_REVIEW,
    activeRunId: null,
  });

  for (let i = 1; i <= 6; i += 1) {
    await createMoveUse(request, {
      moveVersionId: v1ApprovedId,
      cutRef: `cut_stress_${String(i).padStart(2, '0')}_long_reference_identifier`,
      variant: STRESS_VARIANTS[(i - 1) % STRESS_VARIANTS.length]!,
      fills: STRESS_SAMPLE.fills.map((fill) => ({
        ...fill,
        slot: fill.slot,
        kind: fill.kind as MoveSlotInput['material'],
        text:
          fill.slot === 'filing-quote'
            ? `Cut ${i} primary filing citation: ${STRESS_URL_TOKEN.slice(0, 120)}`
            : `${fill.text} (cut ${i})`,
      })),
      anchors: STRESS_SAMPLE.anchors,
    });
  }

  const stamp = Date.now();
  const v2RejectedId = `ver_stress_v2_${stamp}`;
  await insertVersion({
    id: v2RejectedId,
    moveId: primary.move.id,
    versionNumber: 2,
    intent: STRESS_INTENT,
    evidenceTypes: ['source-proof', 'magnitude'],
    slots: STRESS_SLOTS,
    beats: STRESS_BEATS,
    variants: STRESS_VARIANTS,
  });
  await updateVersion(v2RejectedId, {
    status: 'rejected',
    buildStatus: 'idle',
    sample: STRESS_SAMPLE,
    reviewRun: null,
    activeRunId: null,
  });

  const v3FailedExhaustedId = `ver_stress_v3_${stamp}`;
  await insertVersion({
    id: v3FailedExhaustedId,
    moveId: primary.move.id,
    versionNumber: 3,
    intent: STRESS_INTENT,
    evidenceTypes: ['source-proof', 'magnitude'],
    slots: STRESS_SLOTS,
    beats: STRESS_BEATS,
    variants: STRESS_VARIANTS,
  });
  await updateVersion(v3FailedExhaustedId, {
    status: 'proposed',
    buildStatus: 'failed',
    sample: STRESS_SAMPLE,
    reviewRun: STRESS_FAILED_REVIEW,
    failedTask: 'playbook.move.review',
    failedError: 'Checklist did not pass after 3 review rounds.',
    activeRunId: null,
  });

  const v4ReadyWaitingId = `ver_stress_v4_${stamp}`;
  await insertVersion({
    id: v4ReadyWaitingId,
    moveId: primary.move.id,
    versionNumber: 4,
    intent: STRESS_INTENT,
    evidenceTypes: ['source-proof', 'magnitude'],
    slots: STRESS_SLOTS,
    beats: STRESS_BEATS,
    variants: STRESS_VARIANTS,
  });
  await updateVersion(v4ReadyWaitingId, {
    status: 'proposed',
    buildStatus: 'ready',
    sample: STRESS_SAMPLE,
    reviewRun: STRESS_PASSED_REVIEW,
    activeRunId: null,
  });

  const v5BuildingId = `ver_stress_v5_${stamp}`;
  const v5RunId = `run_stress_v5_${stamp}`;
  await insertVersion({
    id: v5BuildingId,
    moveId: primary.move.id,
    versionNumber: 5,
    intent: STRESS_INTENT,
    evidenceTypes: ['source-proof', 'magnitude'],
    slots: STRESS_SLOTS,
    beats: STRESS_BEATS,
    variants: STRESS_VARIANTS,
  });
  await seedRun(v5RunId, 'running', `playbook-move:${primary.move.id}:v5`, [
    { type: 'step_started', payload: { task: 'playbook.move.draft' } },
    { type: 'step_completed', payload: { task: 'playbook.move.draft' } },
    { type: 'step_started', payload: { task: 'playbook.move.measure' } },
    { type: 'step_completed', payload: { task: 'playbook.move.measure' } },
    { type: 'step_started', payload: { task: 'playbook.move.review' } },
  ]);
  await updateVersion(v5BuildingId, {
    status: 'proposed',
    buildStatus: 'building',
    sample: STRESS_SAMPLE,
    reviewRun: null,
    activeRunId: v5RunId,
  });

  const allMoveIds = [primary.move.id];
  for (const [idx, extra] of EXTRA_STRESS_MOVES.entries()) {
    const created = await createMove(
      request,
      moveBody({
        key: extra.key,
        name: extra.name,
        intent: `Stress library move ${extra.name} proving bounded list disclosure and equal row rhythm.`,
        evidenceTypes: [extra.evidence],
      }),
    );
    const vId = created.move.versions[0]!.id;
    await updateVersion(vId, {
      status: idx % 2 === 0 ? 'approved' : 'proposed',
      buildStatus: 'ready',
      sample: MOVE_SAMPLE,
      reviewRun: PASSED_REVIEW,
      activeRunId: null,
    });
    allMoveIds.push(created.move.id);
  }

  return {
    primaryMove: primary.move,
    v1ApprovedId,
    v2RejectedId,
    v3FailedExhaustedId,
    v4ReadyWaitingId,
    v5BuildingId,
    v5RunId,
    allMoveIds,
  };
}

/**
 * Full 48-row pairwise context table (`CTX-01`..`CTX-48`) matching
 * `specs/changes/playbook/test-list.md` lines 86–135:
 * `{320, 375, 768, 1440}` × `{light, dark}` × `{mouse, keyboard, touch}` × `{nominal, stress}`.
 */
export const PLAYBOOK_CONTEXT_MATRIX: readonly ContextSpec[] = (() => {
  const viewports = [
    VIEWPORTS.mobile320,
    VIEWPORTS.mobile375,
    VIEWPORTS.tablet768,
    VIEWPORTS.desktop1440,
  ] as const;
  const schemes = ['light', 'dark'] as const;
  const inputs = ['mouse', 'keyboard', 'touch'] as const;
  const profiles = ['nominal', 'stress'] as const;

  const list: ContextSpec[] = [];
  let index = 1;
  for (const viewport of viewports) {
    for (const colorScheme of schemes) {
      for (const input of inputs) {
        for (const profile of profiles) {
          list.push({
            id: `CTX-${String(index).padStart(2, '0')}`,
            viewport,
            colorScheme,
            input,
            profile,
          });
          index += 1;
        }
      }
    }
  }
  return list;
})();

/**
 * Tablet 800px edge contexts (`REQ-playbook-ui-003.S5`) supplementing `CTX-01`..`CTX-48`.
 */
export const PLAYBOOK_TABLET800_CONTEXTS: readonly ContextSpec[] = [
  {
    id: 'CTX-T800-L',
    viewport: VIEWPORTS.tablet800,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'stress',
  },
  {
    id: 'CTX-T800-D',
    viewport: VIEWPORTS.tablet800,
    colorScheme: 'dark',
    input: 'keyboard',
    profile: 'stress',
  },
];
