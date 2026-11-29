import type {
  Approver,
  ListPresetsOutput,
  NicheId,
  OutputKindId,
  OutputPlan,
  OutputType,
  StepId,
} from '@aio/contract';
import {
  getOutputKindMetadata,
  listOutputKindsMetadata,
  listStepsMetadata,
} from './output-kinds.js';

interface PresetOutputSpec {
  step: StepId;
  name: string;
  kind: OutputKindId;
  approver: Approver;
  brief: string;
}

const FINANCE_PRESET_SPECS: readonly PresetOutputSpec[] = [
  {
    step: 'topic',
    name: 'Series plan',
    kind: 'series-plan',
    approver: 'owner',
    brief: 'Outline the multi-episode arc, thesis, and primary financial filings to examine.',
  },
  {
    step: 'investigation',
    name: 'Research',
    kind: 'fact-sheet',
    approver: 'owner',
    brief: 'Verify key numbers, dates, and quotes directly against primary filings and sources.',
  },
  {
    step: 'investigation',
    name: 'Clippings',
    kind: 'clippings',
    approver: 'agent',
    brief: 'Collect source excerpts, tables, charts, and filing screenshots for visual proof.',
  },
  {
    step: 'script',
    name: 'Script',
    kind: 'script',
    approver: 'owner',
    brief: 'Write a clear, plain-English narration grounded in the verified fact sheet.',
  },
  {
    step: 'script',
    name: 'Disclaimer',
    kind: 'document',
    approver: 'agent',
    brief: 'Standard informational-only disclaimer confirming content is not financial advice.',
  },
  {
    step: 'script',
    name: 'Voice-over',
    kind: 'voice-over',
    approver: 'agent',
    brief: 'Generate clean narration audio with steady pacing and accurate ticker pronunciation.',
  },
  {
    step: 'script',
    name: 'Shot list',
    kind: 'shot-list',
    approver: 'agent',
    brief: 'Map narration timestamps to clippings, charts, and motion callouts.',
  },
  {
    step: 'material',
    name: 'Moves',
    kind: 'moves',
    approver: 'owner',
    brief: 'Design motion graphics and chart animations aligned with the shot list.',
  },
  {
    step: 'material',
    name: 'Cut renders',
    kind: 'cut-renders',
    approver: 'agent',
    brief: 'Render individual timed visual segments ready for final assembly.',
  },
  {
    step: 'assembly',
    name: 'Video',
    kind: 'video',
    approver: 'owner',
    brief: 'Assemble cut renders and voice-over into the final master episode.',
  },
  {
    step: 'assembly',
    name: 'Package',
    kind: 'package',
    approver: 'agent',
    brief: 'Draft title options, description, chapters, and source links for publishing.',
  },
  {
    step: 'assembly',
    name: 'Thumbnail A',
    kind: 'thumbnail',
    approver: 'agent',
    brief: 'Primary high-contrast thumbnail highlighting the core number or tension.',
  },
  {
    step: 'assembly',
    name: 'Thumbnail B',
    kind: 'thumbnail',
    approver: 'agent',
    brief: 'Alternative thumbnail angle for A/B testing click-through rate.',
  },
  {
    step: 'assembly',
    name: 'Shorts',
    kind: 'shorts',
    approver: 'agent',
    brief: 'Cut vertical 60-second highlights from the strongest moments of the video.',
  },
];

export function financePresetPlan(nextId: () => string): OutputPlan {
  const types: OutputType[] = FINANCE_PRESET_SPECS.map((spec) => {
    const kindMeta = getOutputKindMetadata(spec.kind);
    return {
      id: nextId(),
      name: spec.name,
      kind: spec.kind,
      step: spec.step,
      brief: spec.brief,
      checklist: [...kindMeta.defaultChecklist],
      partChecklist: [...kindMeta.defaultPartChecklist],
      approver: spec.approver,
      settings: {},
    };
  });

  return {
    types,
    salvage: 'ai',
  };
}

export function presetPlanForNiche(niche: NicheId, nextId: () => string): OutputPlan {
  if (niche === 'finance') {
    return financePresetPlan(nextId);
  }
  return {
    types: [],
    salvage: 'ai',
  };
}

export function listPresetsMetadata(): ListPresetsOutput {
  return {
    presets: [
      {
        id: 'finance',
        label: 'Finance',
        description: 'Complete 14-output finance explainer pipeline across all five steps.',
        outputCount: FINANCE_PRESET_SPECS.length,
      },
      {
        id: 'custom',
        label: 'Custom',
        description: 'Start with an empty output plan and configure outputs yourself.',
        outputCount: 0,
      },
    ],
    steps: listStepsMetadata(),
    outputKinds: listOutputKindsMetadata(),
  };
}
