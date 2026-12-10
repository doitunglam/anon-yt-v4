import { describe, expect, it } from 'vitest';
import { deriveReviewMap, outputPlanEquals } from './output-plan.js';
import type { OutputPlan } from './channel-schemas.js';

const plan: OutputPlan = {
  salvage: 'ai',
  types: [
    {
      id: 'one',
      name: 'Script',
      kind: 'script',
      step: 'script',
      brief: '',
      checklist: ['a', 'b'],
      partChecklist: [],
      approver: 'owner',
      settings: { outer: { a: 1, b: [2, 3] } },
    },
    {
      id: 'two',
      name: 'Document',
      kind: 'document',
      step: 'script',
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    },
  ],
};

describe('output plan rules', () => {
  it('[REQ-channel-038.S1] compares settings structurally while preserving list and output order', () => {
    const reorderedKeys = structuredClone(plan);
    reorderedKeys.types[0]!.settings = { outer: { b: [2, 3], a: 1 } };
    expect(outputPlanEquals(plan, reorderedKeys)).toBe(true);
    const changedArray = structuredClone(reorderedKeys);
    changedArray.types[0]!.checklist.reverse();
    expect(outputPlanEquals(plan, changedArray)).toBe(false);
    const changedOrder = structuredClone(plan);
    changedOrder.types.reverse();
    expect(outputPlanEquals(plan, changedOrder)).toBe(false);
    const changedSetting = structuredClone(reorderedKeys);
    changedSetting.types[0]!.settings = { outer: { a: 1, b: [3, 2] } };
    expect(outputPlanEquals(plan, changedSetting)).toBe(false);
  });

  it('[REQ-channel-038.S1] derives owner gates and counts including empty steps', () => {
    const map = deriveReviewMap(plan);
    expect(map.steps.find((step) => step.step === 'script')).toEqual({
      step: 'script',
      mode: 'owner',
      outputCount: 2,
      ownerApprovedCount: 1,
    });
    expect(map.steps.find((step) => step.step === 'topic')).toEqual({
      step: 'topic',
      mode: 'auto',
      outputCount: 0,
      ownerApprovedCount: 0,
    });
    expect(map.fullVibe).toBe(false);
    const automatic = {
      ...plan,
      types: plan.types.map((type) => ({ ...type, approver: 'agent' as const })),
    };
    expect(deriveReviewMap(automatic).fullVibe).toBe(true);
  });
});
