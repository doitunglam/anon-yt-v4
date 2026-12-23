import type {
  Cut,
  EpisodeCompositionProps,
  EpisodeDetail,
  EpisodeOutput,
  EpisodeStatus,
  EpisodeStepId,
  EpisodeStepView,
  FieldDefinition,
  ProductionSettings,
} from '@aio/contract';
import { EPISODE_STEP_IDS } from '@aio/contract';

/**
 * Shared UT/Storybook Video profiles (`specs/changes/video/test-list.md` § Shared data profiles).
 * Mirrors `apps/web/e2e/support/video-profiles.ts` conventions for `nominal`, `boundary`, and `stress`.
 */

export interface VideoProfileFixtures {
  episode: EpisodeDetail;
  composition: EpisodeCompositionProps | null;
  settings: ProductionSettings;
  episodesByStatus: Record<EpisodeStatus, EpisodeDetail>;
  episodeFields: FieldDefinition[];
  episodeFieldValues: Record<string, string>;
}

/** Exact 120-char episode title (`test-list.md` EP/BVA & stress profile). */
export const STRESS_EPISODE_TITLE =
  'Quarterly Revenue Inflection Callout With Multi-Beat Document Anchor And Extended Typography Boundary Label For Studio Desk';

/** 96-char unbroken URL token to stress `FadeClamp`, reflow, and row truncation. */
export const STRESS_UNBROKEN_URL =
  'https://filings.example.com/archive/quarterly-debt-footnote-unbroken-reference-alpha-beta-gamma';

/** Unbroken token for horizontal overflow and truncation checks. */
export const STRESS_LONG_TOKEN =
  'UnbrokenEpisodeTokenAlphaBetaGammaDeltaEpsilonZetaEtaThetaIotaKappaLambdaMuNuXiOmicronPiRhoSigmaTau';

/** 400-char question containing the 96-char unbroken URL. */
export const STRESS_QUESTION =
  `How do operating lease footnotes distort reported leverage ratios across retail issuers when compared against ${STRESS_UNBROKEN_URL} and historical balance-sheet schedules across multiple fiscal quarters without inflating EBITDA multiples? `
    .repeat(2)
    .slice(0, 400);

/**
 * ~400-char pitch (392) containing the 96-char unbroken URL, two full sentences: it ends on a
 * sentence, so a reviewer never mistakes its last word for a clipped line.
 */
export const STRESS_PITCH = `Walk through a real Form 10-K lease footnote line by line, reconcile discounted commitments against ${STRESS_UNBROKEN_URL}, and show viewers why headline debt-to-equity understates economic leverage across retail and aviation peers. Close on one chart that puts every peer's lease commitments back on the balance sheet.`;

/** Exact 120-char output name for stress output rows. */
export const STRESS_OUTPUT_NAME =
  'Primary Filing Debt Footnote Reconciliation Brief With Multi-Source Verification And Studio Desk Checkpoints For Assembly';

/** 300-char cut narration for stress `Cuts` row expansion. */
export const STRESS_NARRATION =
  `Operating lease liabilities jumped forty-two percent year over year per Form 10-K Item 8, yet headline debt barely moved because the footnote commitments sat off the main balance sheet until ${STRESS_UNBROKEN_URL} forced full capitalization across every retail segment.`.slice(
    0,
    300,
  );

const NOW = '2026-12-01T10:00:00.000Z';

export function makeDefaultEpisodeOutput(overrides: Partial<EpisodeOutput> = {}): EpisodeOutput {
  return {
    id: 'out_1',
    episodeId: 'ep_1',
    outputTypeId: 'ot_brief',
    step: 'investigation',
    kind: 'document',
    name: 'Fact Sheet',
    approver: 'agent',
    status: 'approved',
    approvedBy: 'agent',
    content: { text: 'Verified filing facts and key figures.' },
    reviewRun: {
      passed: true,
      rounds: [
        {
          round: 1,
          allPassed: true,
          checks: [
            {
              criterion: 'Every figure cites a primary filing.',
              passed: true,
              note: 'All 4 figures cite Form 10-K Item 8.',
            },
          ],
        },
      ],
    },
    checklist: ['Every figure cites a primary filing.'],
    note: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function makeDefaultEpisodeCut(overrides: Partial<Cut> = {}): Cut {
  return {
    id: 'cut_1',
    chapterOrder: 1,
    order: 1,
    wordStart: 0,
    wordEnd: 12,
    startSec: 0,
    endSec: 4.5,
    narration: 'Operating leases hide real debt off the headline balance sheet.',
    sceneNeed: {
      intent: 'Land the headline debt figure as the spoken number hits.',
      feel: 'measured',
      evidence: 'magnitude',
      materialKinds: ['figure', 'phrase'],
      anchors: [{ beat: 'land', wordIndex: 4 }],
    },
    moveVersionId: 'mv_number_lands-v1',
    moveUseId: 'mu_1',
    status: 'composed',
    ...overrides,
  };
}

export function makeDefaultEpisodeSteps(
  stepOverrides: Partial<Record<EpisodeStepId, Partial<EpisodeStepView>>> = {},
): EpisodeStepView[] {
  return EPISODE_STEP_IDS.map((step) => ({
    step,
    state: 'done',
    round: 1,
    outputs: [],
    ...stepOverrides[step],
  }));
}

export function makeDefaultEpisodeDetail(overrides: Partial<EpisodeDetail> = {}): EpisodeDetail {
  return {
    id: 'ep_1',
    seriesId: 'ser_1',
    channelId: 'ch_1',
    order: 1,
    title: 'Why Debt Matters',
    question: 'How do operating leases distort debt ratios?',
    pitch: 'Walk through a retail 10-K footnote to expose hidden lease obligations.',
    status: 'held',
    linePosition: null,
    currentStep: 'assembly',
    activeRunId: 'run_ep_1',
    failedTask: null,
    failedError: null,
    checklistExhausted: false,
    topic: { seriesPlanStatus: 'approved' },
    steps: makeDefaultEpisodeSteps({
      investigation: {
        state: 'done',
        outputs: [
          makeDefaultEpisodeOutput({
            id: 'out_inv_1',
            outputTypeId: 'ot_facts',
            step: 'investigation',
            kind: 'fact-sheet',
            name: 'Fact Sheet',
            approver: 'agent',
            status: 'approved',
            approvedBy: 'agent',
          }),
        ],
      },
      script: {
        state: 'done',
        outputs: [
          makeDefaultEpisodeOutput({
            id: 'out_scr_1',
            outputTypeId: 'ot_script',
            step: 'script',
            kind: 'script',
            name: 'Script',
            approver: 'owner',
            status: 'approved',
            approvedBy: 'owner',
            content: {
              chapters: [
                {
                  order: 1,
                  title: 'The Lease Illusion',
                  text: 'Operating leases hide real debt.',
                  spokenText: 'Operating leases hide real debt.',
                },
              ],
            },
          }),
        ],
      },
      material: {
        state: 'done',
        outputs: [
          makeDefaultEpisodeOutput({
            id: 'out_mat_1',
            outputTypeId: 'ot_moves',
            step: 'material',
            kind: 'moves',
            name: 'Moves',
            approver: 'agent',
            status: 'approved',
            approvedBy: 'agent',
          }),
        ],
      },
      assembly: {
        state: 'held',
        outputs: [
          makeDefaultEpisodeOutput({
            id: 'out_asm_1',
            outputTypeId: 'ot_video',
            step: 'assembly',
            kind: 'video',
            name: 'Video',
            approver: 'owner',
            status: 'proposed',
            approvedBy: null,
            content: {
              draft: {
                path: '/media/episodes/ep_1/draft.mp4',
                durationSec: 42,
                renderedAt: NOW,
              },
            },
          }),
        ],
      },
    }),
    cuts: [
      makeDefaultEpisodeCut({ id: 'cut_1', order: 1, startSec: 0, endSec: 4.5 }),
      makeDefaultEpisodeCut({
        id: 'cut_2',
        order: 2,
        wordStart: 12,
        wordEnd: 24,
        startSec: 4.5,
        endSec: 9.0,
        narration: 'Capitalizing those lease payments doubles effective leverage.',
        moveVersionId: 'mv_mechanism_flow-v1',
        moveUseId: 'mu_2',
      }),
    ],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function makeDefaultEpisodeComposition(
  overrides: Partial<EpisodeCompositionProps> = {},
): EpisodeCompositionProps {
  return {
    fps: 30,
    width: 1920,
    height: 1080,
    durationInFrames: 270,
    chapters: [
      {
        order: 1,
        audioRef: null,
        startFrame: 0,
        words: [
          { text: 'Operating', startFrame: 0 },
          { text: 'leases', startFrame: 12 },
          { text: 'hide', startFrame: 24 },
          { text: 'real', startFrame: 36 },
          { text: 'debt.', startFrame: 48 },
        ],
      },
    ],
    cuts: [
      {
        cutId: 'cut_1',
        startFrame: 0,
        durationFrames: 135,
        version: {
          slots: [
            { name: 'headline', material: 'headline', maxChars: 60, required: true },
            { name: 'figure', material: 'figure', maxChars: 16, required: true },
          ],
          variants: ['default', 'compact'],
          beats: [
            { name: 'enter', anchor: 'clause-start', timing: 'fast', holdSec: 0.6 },
            { name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 },
          ],
        },
        use: {
          variant: 'default',
          fills: [
            { slot: 'headline', kind: 'headline', text: 'Hidden Lease Debt', refs: ['S1'] },
            { slot: 'figure', kind: 'figure', text: '2.4x', refs: ['S1'] },
          ],
          anchors: [
            { beat: 'enter', wordIndex: 0 },
            { beat: 'land', wordIndex: 3 },
          ],
        },
      },
      {
        cutId: 'cut_2',
        startFrame: 135,
        durationFrames: 135,
        version: {
          slots: [{ name: 'phrase', material: 'phrase', maxChars: 80, required: true }],
          variants: ['default'],
          beats: [{ name: 'settle', anchor: 'clause-start', timing: 'moderate', holdSec: 1.2 }],
        },
        use: {
          variant: 'default',
          fills: [
            {
              slot: 'phrase',
              kind: 'phrase',
              text: 'Capitalized obligations double leverage',
              refs: ['S2'],
            },
          ],
          anchors: [{ beat: 'settle', wordIndex: 0 }],
        },
      },
    ],
    ...overrides,
  };
}

export function episodeField(
  key: string,
  label: string,
  overrides: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    key,
    label,
    level: 'episode',
    kind: 'text',
    filledBy: 'owner',
    instruction: `How ${label.toLowerCase()} guides this episode.`,
    givenTo: ['ot_script'],
    removed: false,
    ...overrides,
  };
}

function buildEpisodesByStatus(base: EpisodeDetail): Record<EpisodeStatus, EpisodeDetail> {
  const firstStepOutputs = base.steps[0]?.outputs ?? [];
  return {
    planned: makeDefaultEpisodeDetail({
      id: `${base.id}_planned`,
      title: base.title,
      status: 'planned',
      linePosition: null,
      currentStep: null,
      activeRunId: null,
      steps: makeDefaultEpisodeSteps({
        investigation: { state: 'waiting', round: 0, outputs: [] },
        script: { state: 'waiting', round: 0, outputs: [] },
        material: { state: 'waiting', round: 0, outputs: [] },
        assembly: { state: 'waiting', round: 0, outputs: [] },
      }),
      cuts: [],
    }),
    scripting: makeDefaultEpisodeDetail({
      id: `${base.id}_scripting`,
      title: base.title,
      status: 'scripting',
      linePosition: null,
      currentStep: 'script',
      activeRunId: 'run_script_1',
      steps: makeDefaultEpisodeSteps({
        investigation: { state: 'done', outputs: firstStepOutputs },
        script: { state: 'running', outputs: [] },
        material: { state: 'waiting', round: 0, outputs: [] },
        assembly: { state: 'waiting', round: 0, outputs: [] },
      }),
      cuts: [],
    }),
    waiting: makeDefaultEpisodeDetail({
      id: `${base.id}_waiting`,
      title: base.title,
      status: 'waiting',
      linePosition: 2,
      currentStep: null,
      activeRunId: 'run_wait_1',
      steps: makeDefaultEpisodeSteps({
        investigation: { state: 'waiting', round: 0, outputs: [] },
        script: { state: 'waiting', round: 0, outputs: [] },
        material: { state: 'waiting', round: 0, outputs: [] },
        assembly: { state: 'waiting', round: 0, outputs: [] },
      }),
      cuts: [],
    }),
    producing: makeDefaultEpisodeDetail({
      id: `${base.id}_producing`,
      title: base.title,
      status: 'producing',
      linePosition: null,
      currentStep: 'script',
      activeRunId: 'run_prod_1',
      steps: makeDefaultEpisodeSteps({
        investigation: {
          state: 'done',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_prod_inv',
              step: 'investigation',
              status: 'approved',
              approvedBy: 'agent',
            }),
          ],
        },
        script: {
          state: 'running',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_prod_scr',
              step: 'script',
              kind: 'script',
              name: 'Script',
              status: 'drafting',
              approvedBy: null,
              content: null,
              reviewRun: null,
            }),
          ],
        },
        material: { state: 'waiting', round: 0, outputs: [] },
        assembly: { state: 'waiting', round: 0, outputs: [] },
      }),
      cuts: [],
    }),
    held: base,
    failed: makeDefaultEpisodeDetail({
      id: `${base.id}_failed`,
      title: base.title,
      status: 'failed',
      linePosition: null,
      currentStep: 'script',
      activeRunId: null,
      failedTask: 'episode.script.draft',
      failedError: 'Narration exceeded target duration by 18 seconds.',
      checklistExhausted: false,
      steps: makeDefaultEpisodeSteps({
        investigation: { state: 'done', outputs: firstStepOutputs },
        script: {
          state: 'failed',
          outputs: [
            makeDefaultEpisodeOutput({
              id: 'out_fail_scr',
              step: 'script',
              kind: 'script',
              name: 'Script',
              status: 'failed',
              approvedBy: null,
            }),
          ],
        },
        material: { state: 'waiting', round: 0, outputs: [] },
        assembly: { state: 'waiting', round: 0, outputs: [] },
      }),
    }),
    cancelled: makeDefaultEpisodeDetail({
      id: `${base.id}_cancelled`,
      title: base.title,
      status: 'cancelled',
      linePosition: null,
      currentStep: 'script',
      activeRunId: null,
      steps: makeDefaultEpisodeSteps({
        investigation: { state: 'done', outputs: firstStepOutputs },
        script: { state: 'outdated', outputs: [] },
        material: { state: 'waiting', round: 0, outputs: [] },
        assembly: { state: 'waiting', round: 0, outputs: [] },
      }),
      cuts: [],
    }),
    done: makeDefaultEpisodeDetail({
      id: `${base.id}_done`,
      title: base.title,
      status: 'done',
      linePosition: null,
      currentStep: null,
      activeRunId: null,
      steps: base.steps.map((step) => ({
        ...step,
        state: 'done',
        outputs: step.outputs.map((output) => ({
          ...output,
          status: 'approved',
          approvedBy: output.approver,
        })),
      })),
      cuts: base.cuts,
    }),
  };
}

export function makeNominalVideoFixtures(): VideoProfileFixtures {
  const episode = makeDefaultEpisodeDetail();
  return {
    episode,
    composition: makeDefaultEpisodeComposition(),
    settings: {
      episodesInProduction: 3,
      seriesPlanReviewRounds: 3,
      playbookMoveReviewRounds: 3,
      episodeReviewRounds: 3,
    },
    episodesByStatus: buildEpisodesByStatus(episode),
    episodeFields: [
      episodeField('hook_angle', 'Hook Angle', { filledBy: 'ai' }),
      episodeField('key_tickers', 'Key Tickers', { filledBy: 'owner' }),
    ],
    episodeFieldValues: {
      hook_angle: '',
      key_tickers: 'AAPL, MSFT',
    },
  };
}

export function makeBoundaryVideoFixtures(): VideoProfileFixtures {
  const planned = makeDefaultEpisodeDetail({
    id: 'ep_boundary',
    title: 'A',
    question: '',
    pitch: '',
    status: 'planned',
    linePosition: null,
    currentStep: null,
    activeRunId: null,
    steps: makeDefaultEpisodeSteps({
      investigation: { state: 'waiting', round: 0, outputs: [] },
      script: { state: 'waiting', round: 0, outputs: [] },
      material: { state: 'waiting', round: 0, outputs: [] },
      assembly: { state: 'waiting', round: 0, outputs: [] },
    }),
    cuts: [
      makeDefaultEpisodeCut({
        id: 'cut_unresolved',
        moveVersionId: null,
        moveUseId: null,
        status: 'waiting-move',
      }),
    ],
  });
  const byStatus = buildEpisodesByStatus(planned);
  byStatus.waiting = { ...byStatus.waiting, linePosition: 11 };
  byStatus.failed = { ...byStatus.failed, checklistExhausted: true };

  return {
    episode: planned,
    composition: null,
    settings: {
      episodesInProduction: 1,
      seriesPlanReviewRounds: 3,
      playbookMoveReviewRounds: 3,
      episodeReviewRounds: 3,
    },
    episodesByStatus: byStatus,
    episodeFields: [],
    episodeFieldValues: {},
  };
}

export function makeStressVideoFixtures(): VideoProfileFixtures {
  const sixChecks = Array.from({ length: 6 }, (_, i) => `Checklist criterion ${i + 1} verified.`);
  const sixReviewChecks = sixChecks.map((criterion, i) => ({
    criterion,
    passed: i < 5,
    note: i === 5 ? `Review failed against ${STRESS_UNBROKEN_URL}` : 'Verified.',
  }));

  const stressOutputsForStep = (step: EpisodeStepId, count: number): EpisodeOutput[] =>
    Array.from({ length: count }, (_, idx) => {
      const isSkipped = step === 'assembly' && idx === count - 1;
      return makeDefaultEpisodeOutput({
        id: `out_stress_${step}_${idx + 1}`,
        episodeId: 'ep_stress',
        outputTypeId: `ot_${step}_${idx + 1}`,
        step,
        kind: step === 'assembly' && idx === 0 ? 'video' : 'document',
        name: idx === 0 ? STRESS_OUTPUT_NAME : `${step} output ${idx + 1}`,
        approver: idx % 2 === 0 ? 'owner' : 'agent',
        status: isSkipped ? 'skipped' : step === 'assembly' ? 'proposed' : 'approved',
        approvedBy: isSkipped || step === 'assembly' ? null : idx % 2 === 0 ? 'owner' : 'agent',
        checklist: sixChecks,
        reviewRun: isSkipped
          ? null
          : {
              passed: false,
              rounds: [{ round: 1, allPassed: false, checks: sixReviewChecks }],
            },
        note: isSkipped ? 'Not built in Stage 4' : null,
        content:
          step === 'assembly' && idx === 0
            ? {
                draft: {
                  path: '/media/episodes/ep_stress/draft.mp4',
                  durationSec: 185,
                  renderedAt: NOW,
                },
              }
            : { text: STRESS_NARRATION },
      });
    });

  const stressCuts: Cut[] = Array.from({ length: 8 }, (_, idx) =>
    makeDefaultEpisodeCut({
      id: `cut_stress_${idx + 1}`,
      order: idx + 1,
      startSec: idx * 5,
      endSec: (idx + 1) * 5,
      narration: `${idx + 1}. ${STRESS_NARRATION}`,
      sceneNeed: {
        intent: `Visualize ${STRESS_LONG_TOKEN} across ${STRESS_UNBROKEN_URL}`,
        feel: 'dense',
        evidence: 'mechanism',
        materialKinds: ['figure', 'filing-excerpt'],
        anchors: [{ beat: 'land', wordIndex: 2 }],
      },
      moveVersionId: idx === 7 ? null : `mv_stress_${idx + 1}-v1`,
      status: idx === 7 ? 'waiting-move' : 'composed',
    }),
  );

  const stressEpisode = makeDefaultEpisodeDetail({
    id: 'ep_stress',
    title: STRESS_EPISODE_TITLE,
    question: STRESS_QUESTION,
    pitch: STRESS_PITCH,
    status: 'held',
    currentStep: 'assembly',
    steps: makeDefaultEpisodeSteps({
      investigation: { state: 'done', outputs: stressOutputsForStep('investigation', 2) },
      script: { state: 'done', outputs: stressOutputsForStep('script', 4) },
      material: { state: 'done', outputs: stressOutputsForStep('material', 3) },
      assembly: { state: 'held', outputs: stressOutputsForStep('assembly', 5) },
    }),
    cuts: stressCuts,
  });

  return {
    episode: stressEpisode,
    composition: makeDefaultEpisodeComposition(),
    settings: {
      episodesInProduction: 10,
      seriesPlanReviewRounds: 3,
      playbookMoveReviewRounds: 3,
      episodeReviewRounds: 3,
    },
    episodesByStatus: buildEpisodesByStatus(stressEpisode),
    episodeFields: [
      episodeField('hook_angle', 'Hook Angle', { filledBy: 'ai', kind: 'lines' }),
      episodeField('key_tickers', 'Key Tickers', { filledBy: 'owner' }),
      episodeField('primary_filing', 'Primary Filing', { filledBy: 'owner' }),
      episodeField('audience_frame', 'Audience Frame', { filledBy: 'ai', kind: 'lines' }),
      episodeField('compliance_note', 'Compliance Note', { filledBy: 'owner' }),
    ],
    episodeFieldValues: {
      hook_angle: STRESS_NARRATION,
      key_tickers: STRESS_LONG_TOKEN,
      primary_filing: STRESS_UNBROKEN_URL,
      audience_frame: '',
      compliance_note: 'Verify all cited figures against 10-K.',
    },
  };
}
