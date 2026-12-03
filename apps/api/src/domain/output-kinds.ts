import {
  STEP_IDS,
  type FieldDefinition,
  type OutputKindId,
  type OutputKindMetadata,
  type OutputPlan,
  type OutputTypeInput,
  type PlanProblem,
  type PlanValidation,
  type ReviewMap,
  type ReviewMapStep,
  type StepId,
  type StepMetadata,
} from '@aio/contract';
import { InvalidChannelInputError } from './channel.js';

const STEP_METADATA: readonly StepMetadata[] = [
  { id: 'topic', order: 1, label: 'Topic' },
  { id: 'investigation', order: 2, label: 'Investigation' },
  { id: 'script', order: 3, label: 'Script' },
  { id: 'material', order: 4, label: 'Material' },
  { id: 'assembly', order: 5, label: 'Assembly' },
];

const STEP_ORDER: Record<StepId, number> = {
  topic: 1,
  investigation: 2,
  script: 3,
  material: 4,
  assembly: 5,
};

export const SERIES_PLAN_DEFAULT_CHECKLIST: readonly string[] = [
  'Premise and viewer promise are specific, clear, and aligned with the channel brief',
  'Episode slate matches the requested episode count in logical order',
  'Every episode has a distinct question, pitch, and non-overlapping angle',
  'No episode repeats an existing in-production episode on this series',
];

const VOICE_OVER_CORE_CHECKLIST: readonly string[] = [
  'Audio levels are consistent with no clipping or background noise',
  'Pronunciation of tickers, names, and numbers matches the script',
  'Pacing and pauses leave clean room for visual cuts',
];

const VIDEO_CORE_CHECKLIST: readonly string[] = [
  'Audio and visual cuts stay in sync from intro to outro',
  'Every claim and graphic matches the approved script and fact sheet',
  'No missing frames, placeholder text, or render artifacts',
];

const OUTPUT_KINDS_METADATA: readonly OutputKindMetadata[] = [
  {
    id: 'series-plan',
    label: 'Series plan',
    step: 'topic',
    parts: false,
    needs: [],
    max: 1,
    // No built-in default here: the finance preset leaves this checklist empty and a plan run
    // falls back to SERIES_PLAN_DEFAULT_CHECKLIST (series-start-input.ts, REQ-series-006.M2), which
    // keeps the preset metadata identical to every other built-in kind (REQ-channel-004.S1).
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'fact-sheet',
    label: 'Fact sheet',
    step: 'investigation',
    parts: false,
    needs: ['series-plan'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'clippings',
    label: 'Clippings',
    step: 'investigation',
    parts: true,
    needs: ['fact-sheet'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'script',
    label: 'Script',
    step: 'script',
    parts: false,
    needs: ['fact-sheet'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'voice-over',
    label: 'Voice-over',
    step: 'script',
    parts: true,
    needs: ['script'],
    max: null,
    defaultChecklist: [...VOICE_OVER_CORE_CHECKLIST],
    defaultPartChecklist: [],
  },
  {
    id: 'shot-list',
    label: 'Shot list',
    step: 'script',
    parts: false,
    needs: ['voice-over', 'clippings'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'moves',
    label: 'Moves',
    step: 'material',
    parts: true,
    needs: ['shot-list'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'cut-renders',
    label: 'Cut renders',
    step: 'material',
    parts: true,
    needs: ['shot-list', 'moves'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'video',
    label: 'Video',
    step: 'assembly',
    parts: false,
    needs: ['cut-renders', 'voice-over'],
    max: null,
    defaultChecklist: [...VIDEO_CORE_CHECKLIST],
    defaultPartChecklist: [],
  },
  {
    id: 'package',
    label: 'Package',
    step: 'assembly',
    parts: false,
    needs: ['script'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'thumbnail',
    label: 'Thumbnail',
    step: 'assembly',
    parts: false,
    needs: ['script'],
    max: 2,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'shorts',
    label: 'Shorts',
    step: 'assembly',
    parts: true,
    needs: ['video'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'document',
    label: 'Document',
    step: 'any',
    parts: false,
    needs: [],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'fields',
    label: 'Fields',
    step: 'any',
    parts: false,
    needs: [],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
];

const OUTPUT_KINDS_BY_ID: ReadonlyMap<OutputKindId, OutputKindMetadata> = new Map(
  OUTPUT_KINDS_METADATA.map((meta) => [meta.id, meta]),
);

export function listStepsMetadata(): StepMetadata[] {
  return STEP_METADATA.map((step) => ({ ...step }));
}

export function listOutputKindsMetadata(): OutputKindMetadata[] {
  return OUTPUT_KINDS_METADATA.map((meta) => ({
    ...meta,
    needs: [...meta.needs],
    defaultChecklist: [...meta.defaultChecklist],
    defaultPartChecklist: [...meta.defaultPartChecklist],
  }));
}

export function getOutputKindMetadata(kind: OutputKindId): OutputKindMetadata {
  const meta = OUTPUT_KINDS_BY_ID.get(kind);
  if (!meta) {
    throw new InvalidChannelInputError(`Unknown output kind: ${kind}`);
  }
  return {
    ...meta,
    needs: [...meta.needs],
    defaultChecklist: [...meta.defaultChecklist],
    defaultPartChecklist: [...meta.defaultPartChecklist],
  };
}

export function assertOutputTypesMatchSteps(types: OutputTypeInput[]): void {
  const listedIds = new Set<string>();
  for (const outputType of types) {
    if (outputType.id) {
      if (listedIds.has(outputType.id)) {
        throw new InvalidChannelInputError(`Output ${outputType.id} listed twice`);
      }
      listedIds.add(outputType.id);
    }
  }
  for (const outputType of types) {
    const meta = getOutputKindMetadata(outputType.kind);
    if (meta.step !== 'any' && meta.step !== outputType.step) {
      throw new InvalidChannelInputError(
        `Output kind "${outputType.kind}" belongs to step "${meta.step}", not "${outputType.step}"`,
      );
    }
  }
}

export function validateOutputPlan(
  plan: OutputPlan,
  fieldDefinitions: readonly FieldDefinition[] = [],
): PlanValidation {
  if (plan.types.length === 0) {
    return {
      valid: false,
      refusal: 'No outputs',
      problems: [{ code: 'NO_OUTPUTS', message: 'No outputs' }],
    };
  }

  const problems: PlanProblem[] = [];

  const hasSeriesPlan = plan.types.some((t) => t.kind === 'series-plan');
  if (!hasSeriesPlan) {
    problems.push({
      code: 'MISSING_SERIES_PLAN',
      message: 'No Series plan',
    });
  }

  // Sort stably by step order while preserving intra-step order
  const orderedTypes = [...plan.types].sort((a, b) => STEP_ORDER[a.step] - STEP_ORDER[b.step]);

  const seenKinds = new Set<OutputKindId>();
  for (const outputType of orderedTypes) {
    const meta = getOutputKindMetadata(outputType.kind);
    for (const neededKind of meta.needs) {
      if (!seenKinds.has(neededKind)) {
        const neededMeta = getOutputKindMetadata(neededKind);
        problems.push({
          code: 'MISSING_PREREQUISITE',
          typeId: outputType.id,
          message: `${outputType.name} needs ${neededMeta.label}`,
        });
      }
    }
    seenKinds.add(outputType.kind);
  }

  const kindCounts = new Map<OutputKindId, number>();
  for (const outputType of plan.types) {
    kindCounts.set(outputType.kind, (kindCounts.get(outputType.kind) ?? 0) + 1);
  }
  for (const [kind, count] of kindCounts.entries()) {
    const meta = getOutputKindMetadata(kind);
    if (meta.max !== null && count > meta.max) {
      problems.push({
        code: 'MAX_EXCEEDED',
        message: `${meta.label} allows at most ${meta.max}`,
      });
    }
  }

  const seriesFieldsCount = plan.types.filter(
    (t) => t.kind === 'fields' && t.step === 'topic',
  ).length;
  const episodeFieldsCount = plan.types.filter(
    (t) => t.kind === 'fields' && t.step !== 'topic',
  ).length;

  if (seriesFieldsCount > 1) {
    problems.push({
      code: 'DUPLICATE_FIELDS',
      message: 'Series fields planned twice',
    });
  }
  if (episodeFieldsCount > 1) {
    problems.push({
      code: 'DUPLICATE_FIELDS',
      message: 'Episode fields planned twice',
    });
  }

  const activeAiSeriesFields = fieldDefinitions.some(
    (d) => !d.removed && d.level === 'series' && d.filledBy === 'ai',
  );
  if (activeAiSeriesFields && seriesFieldsCount === 0) {
    problems.push({
      code: 'MISSING_FIELDS_OUTPUT',
      message:
        'Series fields are filled by an agent, but no Fields output fills them. Add a Fields output to Topic.',
    });
  }

  const activeAiEpisodeFields = fieldDefinitions.some(
    (d) => !d.removed && d.level === 'episode' && d.filledBy === 'ai',
  );
  if (activeAiEpisodeFields && episodeFieldsCount === 0) {
    problems.push({
      code: 'MISSING_FIELDS_OUTPUT',
      message:
        'Episode fields are filled by an agent, but no Fields output fills them. Add a Fields output after Topic.',
    });
  }

  return {
    valid: problems.length === 0,
    refusal: problems[0]?.message ?? null,
    problems,
  };
}

export function deriveReviewMap(plan: OutputPlan): ReviewMap {
  const steps: ReviewMapStep[] = STEP_IDS.map((step) => {
    const stepOutputs = plan.types.filter((t) => t.step === step);
    const ownerApprovedCount = stepOutputs.filter((t) => t.approver === 'owner').length;
    return {
      step,
      mode: ownerApprovedCount > 0 ? 'owner' : 'auto',
      outputCount: stepOutputs.length,
      ownerApprovedCount,
    };
  });

  return {
    steps,
    fullVibe: steps.every((s) => s.mode === 'auto'),
  };
}
