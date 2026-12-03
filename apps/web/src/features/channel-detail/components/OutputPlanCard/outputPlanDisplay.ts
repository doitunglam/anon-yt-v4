import type { OutputType, StepId } from '@aio/contract';
import { UI } from '../../../../shared/ui';
import { STEP_LABELS } from '../../model/channelDetailLabels';

export const PRODUCTION_PLAN_ANCHOR = 'production-plan';

/** A step shows its first rows only; the rest sit behind `Show N more in <Step>` (ui-guide §1.4). */
export const VISIBLE_STEP_OUTPUTS = 3;

export function showMoreStepOutputsName(step: StepId, count: number): string {
  return UI.showMoreStepOutputsButton(STEP_LABELS[step], count).name;
}

export function showLessStepOutputsName(step: StepId): string {
  return UI.showLessStepOutputsButton(STEP_LABELS[step]).name;
}

/**
 * Steps that must open because an output newly landed on a hidden index: a move, keyboard drag,
 * drop or add that puts an output at position > 3 of a step it was not hidden in before.
 */
export function stepsRevealingMovedOutputs(
  previous: readonly OutputType[],
  next: readonly OutputType[],
): StepId[] {
  const before = new Map<string, { step: StepId; index: number }>();
  const counters = new Map<StepId, number>();
  for (const output of previous) {
    const index = counters.get(output.step) ?? 0;
    counters.set(output.step, index + 1);
    before.set(output.id, { step: output.step, index });
  }
  counters.clear();
  const reveal = new Set<StepId>();
  for (const output of next) {
    const index = counters.get(output.step) ?? 0;
    counters.set(output.step, index + 1);
    if (index < VISIBLE_STEP_OUTPUTS) continue;
    const prior = before.get(output.id);
    if (!prior || prior.step !== output.step || prior.index < VISIBLE_STEP_OUTPUTS) {
      reveal.add(output.step);
    }
  }
  return [...reveal];
}
