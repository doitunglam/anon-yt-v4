import type { FieldDefinition, OutputPlan, OutputType } from '@aio/contract';
import { describe, expect, it } from 'vitest';
import { InvalidChannelInputError } from './channel.js';
import {
  assertOutputTypesMatchSteps,
  deriveReviewMap,
  listOutputKindsMetadata,
  listStepsMetadata,
  validateOutputPlan,
} from './output-kinds.js';

function makeOutput(
  overrides: Partial<OutputType> & Pick<OutputType, 'id' | 'name' | 'kind' | 'step'>,
): OutputType {
  return {
    brief: '',
    checklist: [],
    partChecklist: [],
    approver: 'agent',
    settings: {},
    ...overrides,
  };
}

describe('output-kinds domain logic', () => {
  it('[REQ-channel-004.S1] lists the five fixed episode steps in order and all 14 built-in output kinds', () => {
    const steps = listStepsMetadata();
    expect(steps.map((s) => [s.order, s.id])).toEqual([
      [1, 'topic'],
      [2, 'investigation'],
      [3, 'script'],
      [4, 'material'],
      [5, 'assembly'],
    ]);

    const kinds = listOutputKindsMetadata();
    expect(kinds.map((k) => k.id)).toEqual(
      expect.arrayContaining([
        'series-plan',
        'fact-sheet',
        'clippings',
        'script',
        'voice-over',
        'shot-list',
        'moves',
        'cut-renders',
        'video',
        'package',
        'thumbnail',
        'shorts',
        'document',
        'fields',
      ]),
    );
    expect(kinds).toHaveLength(14);

    const shotList = kinds.find((k) => k.id === 'shot-list');
    expect(shotList?.needs).toEqual(expect.arrayContaining(['voice-over', 'clippings']));

    const cutRenders = kinds.find((k) => k.id === 'cut-renders');
    expect(cutRenders?.needs).toEqual(expect.arrayContaining(['shot-list', 'moves']));

    const thumbnail = kinds.find((k) => k.id === 'thumbnail');
    expect(thumbnail?.max).toBe(2);
  });

  it('[REQ-channel-004.S2] rejects an output type placed in an incompatible step', () => {
    expect(() =>
      assertOutputTypesMatchSteps([
        {
          name: 'Video',
          kind: 'video',
          step: 'topic',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
      ]),
    ).toThrow(InvalidChannelInputError);

    expect(() =>
      assertOutputTypesMatchSteps([
        {
          name: 'Video',
          kind: 'video',
          step: 'topic',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
      ]),
    ).toThrow(/assembly/i);
  });

  it('[REQ-channel-007.S1] reports "No outputs" for an empty plan and "No Series plan" when series-plan is missing', () => {
    const emptyValidation = validateOutputPlan({ types: [], salvage: 'ai' });
    expect(emptyValidation.valid).toBe(false);
    expect(emptyValidation.refusal).toBe('No outputs');

    const noSeriesValidation = validateOutputPlan({
      salvage: 'ai',
      types: [
        makeOutput({
          id: 'out_doc',
          name: 'Notes',
          kind: 'document',
          step: 'topic',
        }),
      ],
    });
    expect(noSeriesValidation.valid).toBe(false);
    expect(noSeriesValidation.refusal).toBe('No Series plan');
  });

  it('[REQ-channel-007.S3][REQ-channel-007.S4] detects missing prerequisites, max cardinality violations, duplicate fields, and missing AI fields output', () => {
    const missingPrereq = validateOutputPlan({
      salvage: 'ai',
      types: [
        makeOutput({
          id: 'o1',
          name: 'Series plan',
          kind: 'series-plan',
          step: 'topic',
          approver: 'owner',
        }),
        makeOutput({ id: 'o2', name: 'Script', kind: 'script', step: 'script', approver: 'owner' }),
      ],
    });
    expect(missingPrereq.valid).toBe(false);
    expect(missingPrereq.refusal).toBe('Script needs Fact sheet');
    expect(missingPrereq.problems.some((p) => p.message === 'Script needs Fact sheet')).toBe(true);

    const tooManyThumbs = validateOutputPlan({
      salvage: 'ai',
      types: [
        makeOutput({ id: 'o1', name: 'Series plan', kind: 'series-plan', step: 'topic' }),
        makeOutput({ id: 'o2', name: 'Research', kind: 'fact-sheet', step: 'investigation' }),
        makeOutput({ id: 'o3', name: 'Script', kind: 'script', step: 'script' }),
        makeOutput({ id: 't1', name: 'Thumb A', kind: 'thumbnail', step: 'assembly' }),
        makeOutput({ id: 't2', name: 'Thumb B', kind: 'thumbnail', step: 'assembly' }),
        makeOutput({ id: 't3', name: 'Thumb C', kind: 'thumbnail', step: 'assembly' }),
      ],
    });
    expect(tooManyThumbs.valid).toBe(false);
    expect(tooManyThumbs.problems.some((p) => /Thumbnail allows at most 2/i.test(p.message))).toBe(
      true,
    );

    const dupFields = validateOutputPlan({
      salvage: 'ai',
      types: [
        makeOutput({ id: 'o1', name: 'Series plan', kind: 'series-plan', step: 'topic' }),
        makeOutput({ id: 'f1', name: 'Episode Fields 1', kind: 'fields', step: 'investigation' }),
        makeOutput({ id: 'f2', name: 'Episode Fields 2', kind: 'fields', step: 'script' }),
      ],
    });
    expect(dupFields.valid).toBe(false);
    expect(dupFields.problems.some((p) => p.message === 'Episode fields planned twice')).toBe(true);

    const aiFieldDefs: FieldDefinition[] = [
      {
        key: 'hook-angle',
        label: 'Hook Angle',
        level: 'episode',
        kind: 'text',
        filledBy: 'ai',
        instruction: 'Extract the sharpest hook',
        givenTo: [],
        removed: false,
      },
    ];
    const missingFieldsOutput = validateOutputPlan(
      {
        salvage: 'ai',
        types: [makeOutput({ id: 'o1', name: 'Series plan', kind: 'series-plan', step: 'topic' })],
      },
      aiFieldDefs,
    );
    expect(missingFieldsOutput.valid).toBe(false);
    expect(missingFieldsOutput.problems.map((p) => p.message)).toContain(
      'Episode fields are filled by an agent, but no Fields output fills them. Add a Fields output after Topic.',
    );

    const missingSeriesFieldsOutput = validateOutputPlan(
      {
        salvage: 'ai',
        types: [makeOutput({ id: 'o1', name: 'Series plan', kind: 'series-plan', step: 'topic' })],
      },
      [{ ...aiFieldDefs[0]!, key: 'arc', label: 'Arc', level: 'series' }],
    );
    expect(missingSeriesFieldsOutput.valid).toBe(false);
    expect(missingSeriesFieldsOutput.problems.map((p) => p.message)).toContain(
      'Series fields are filled by an agent, but no Fields output fills them. Add a Fields output to Topic.',
    );
  });

  it('[REQ-channel-008] derives per-step review map and fullVibe flag from output approvers', () => {
    const planWithOwnerGates: OutputPlan = {
      salvage: 'ai',
      types: [
        makeOutput({
          id: 'o1',
          name: 'Series plan',
          kind: 'series-plan',
          step: 'topic',
          approver: 'owner',
        }),
        makeOutput({
          id: 'o2',
          name: 'Research',
          kind: 'fact-sheet',
          step: 'investigation',
          approver: 'agent',
        }),
        makeOutput({ id: 'o3', name: 'Script', kind: 'script', step: 'script', approver: 'owner' }),
        makeOutput({
          id: 'o4',
          name: 'Voice-over',
          kind: 'voice-over',
          step: 'script',
          approver: 'agent',
        }),
      ],
    };

    const map = deriveReviewMap(planWithOwnerGates);
    expect(map.fullVibe).toBe(false);
    expect(map.steps).toEqual([
      { step: 'topic', mode: 'owner', outputCount: 1, ownerApprovedCount: 1 },
      { step: 'investigation', mode: 'auto', outputCount: 1, ownerApprovedCount: 0 },
      { step: 'script', mode: 'owner', outputCount: 2, ownerApprovedCount: 1 },
      { step: 'material', mode: 'auto', outputCount: 0, ownerApprovedCount: 0 },
      { step: 'assembly', mode: 'auto', outputCount: 0, ownerApprovedCount: 0 },
    ]);

    const autoPlan: OutputPlan = {
      salvage: 'ai',
      types: planWithOwnerGates.types.map((t) => ({ ...t, approver: 'agent' })),
    };
    const autoMap = deriveReviewMap(autoPlan);
    expect(autoMap.fullVibe).toBe(true);
    expect(autoMap.steps.every((s) => s.mode === 'auto')).toBe(true);
  });
});
