import type {
  Approver,
  FieldDefinition,
  FieldLevel,
  FieldKind,
  ListPresetsOutput,
  NicheId,
  OutputKindId,
  OutputPlan,
  OutputType,
  StepId,
} from '@aio/contract';
import { slugFieldKey } from './custom-fields.js';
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

/** One custom-field definition of a niche preset, before its key is slugged (`REQ-channel-031`). */
export interface PresetFieldSpec {
  label: string;
  level: FieldLevel;
  kind: FieldKind;
  instruction: string;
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

const FINANCE_PRESET_FIELD_SPECS: readonly PresetFieldSpec[] = [
  {
    label: 'Target audience',
    level: 'channel',
    kind: 'text',
    instruction:
      'Who every episode is written for, so agents pick vocabulary and examples from it.',
  },
  {
    label: 'Disclaimer tagline',
    level: 'channel',
    kind: 'text',
    instruction: 'Spoken at the end of every voice-over and pasted into every upload description.',
  },
  {
    label: 'House tone',
    level: 'channel',
    kind: 'text',
    instruction: 'How the narrator sounds in every episode, in a few adjectives.',
  },
  {
    label: 'Core thesis',
    level: 'series',
    kind: 'text',
    instruction: 'The one claim the whole series argues.',
  },
  {
    label: 'Key tickers',
    level: 'series',
    kind: 'lines',
    instruction: 'Companies the series covers, one per line.',
  },
  {
    label: 'Episode angle',
    level: 'episode',
    kind: 'text',
    instruction: 'The hook that makes this filing worth a video.',
  },
  {
    label: 'Primary sources',
    level: 'episode',
    kind: 'lines',
    instruction: 'Links to the filings the script must cite, one per line.',
  },
  {
    label: 'Key numbers',
    level: 'episode',
    kind: 'lines',
    instruction: 'Figures the voice-over must say exactly, one per line.',
  },
];

const CUSTOM_PRESET_FIELD_SPECS: readonly PresetFieldSpec[] = [
  {
    label: 'Target audience',
    level: 'channel',
    kind: 'text',
    instruction:
      'Who every episode is written for, so agents pick vocabulary and examples from it.',
  },
  {
    label: 'House tone',
    level: 'channel',
    kind: 'text',
    instruction: 'How the narrator sounds in every episode, in a few adjectives.',
  },
  {
    label: 'Series premise',
    level: 'series',
    kind: 'text',
    instruction: 'What the series is about and why it is worth following.',
  },
  {
    label: 'Episode focus',
    level: 'episode',
    kind: 'text',
    instruction: 'The one question this episode answers.',
  },
];

const PRESET_FIELD_SPECS: Record<NicheId, readonly PresetFieldSpec[]> = {
  finance: FINANCE_PRESET_FIELD_SPECS,
  custom: CUSTOM_PRESET_FIELD_SPECS,
};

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

/**
 * The custom-field preset of a niche (`REQ-channel-031` M1, M2): every definition `filledBy:
 * 'owner'` (so a new channel stays plan-valid without planning a `fields` output type), `givenTo:
 * []`, `removed: false`, and keys slugged by the normal rules.
 *
 * Every call builds fresh definitions with fresh `givenTo` arrays, so a seeded channel never
 * shares a preset's arrays with another channel or with the preset itself.
 */
export function presetFieldsForNiche(niche: NicheId): FieldDefinition[] {
  const takenKeys: string[] = [];
  return PRESET_FIELD_SPECS[niche].map((spec) => {
    const key = slugFieldKey(spec.label, takenKeys);
    takenKeys.push(key);
    return {
      key,
      label: spec.label,
      level: spec.level,
      kind: spec.kind,
      filledBy: 'owner',
      instruction: spec.instruction,
      givenTo: [],
      removed: false,
    };
  });
}

export function listPresetsMetadata(): ListPresetsOutput {
  return {
    presets: [
      {
        id: 'finance',
        label: 'Finance',
        description: 'Complete 14-output finance explainer pipeline across all five steps.',
        outputCount: FINANCE_PRESET_SPECS.length,
        fields: presetFieldsForNiche('finance'),
      },
      {
        id: 'custom',
        label: 'Custom',
        description: 'Start with an empty output plan and configure outputs yourself.',
        outputCount: 0,
        fields: presetFieldsForNiche('custom'),
      },
    ],
    steps: listStepsMetadata(),
    outputKinds: listOutputKindsMetadata(),
  };
}
