import type { ListPresetsOutput, NicheId, OutputPlan } from '@aio/contract';

export function financePresetPlan(_nextId: () => string): OutputPlan {
  throw new Error('NotImplemented');
}

export function presetPlanForNiche(_niche: NicheId, _nextId: () => string): OutputPlan {
  throw new Error('NotImplemented');
}

export function listPresetsMetadata(): ListPresetsOutput {
  throw new Error('NotImplemented');
}
