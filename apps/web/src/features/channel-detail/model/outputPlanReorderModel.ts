import type { OutputKindId, OutputType, StepId } from '@aio/contract';
import { STEP_LABELS } from './channelDetailLabels';

/** The five pipeline steps in display order (`REQ-channel-030` M1). */
const STEP_ORDER: readonly StepId[] = ['topic', 'investigation', 'script', 'material', 'assembly'];

/**
 * The step each output kind is fixed to, mirrored from the API's output-kind metadata.
 *
 * A fixed kind may only move inside its own step; an `'any'` kind (`document`, `fields`) may move
 * between steps (`REQ-channel-030` M3). The kind's step is not part of the channel payload, so the
 * client keeps this small mirror instead of guessing from the output's current step.
 */
const OUTPUT_KIND_STEP: Record<OutputKindId, StepId | 'any'> = {
  'series-plan': 'topic',
  'fact-sheet': 'investigation',
  clippings: 'investigation',
  script: 'script',
  'voice-over': 'script',
  'shot-list': 'script',
  moves: 'material',
  'cut-renders': 'material',
  video: 'assembly',
  package: 'assembly',
  thumbnail: 'assembly',
  shorts: 'assembly',
  document: 'any',
  fields: 'any',
};

/** True when the kind may move between steps (`'any'`-step kinds such as `document`). */
export function isAnyStepKind(kind: OutputKindId): boolean {
  return OUTPUT_KIND_STEP[kind] === 'any';
}

interface StepGroup {
  step: StepId;
  items: OutputType[];
}

function groupByStep(types: readonly OutputType[]): StepGroup[] {
  return STEP_ORDER.map((step) => ({
    step,
    items: types.filter((type) => type.step === step),
  }));
}

function flatten(groups: readonly StepGroup[]): OutputType[] {
  return groups.flatMap((group) => group.items);
}

function swap(items: OutputType[], first: number, second: number): void {
  const a = items[first];
  const b = items[second];
  if (!a || !b) return;
  items[first] = b;
  items[second] = a;
}

/**
 * The plan after `Move up`/`Move down` in a row `Menu` (`REQ-channel-030` M2, M3).
 *
 * - A fixed-step output moves to the next fixed output of its own step, skipping `'any'` outputs
 *   (which do not belong to the step's fixed order); at the end of that order the move is disabled.
 * - An `'any'`-step output swaps with its neighbour inside the step and, at a step boundary, moves
 *   into the adjacent step.
 */
export function moveInMenu(
  types: readonly OutputType[],
  output: OutputType,
  direction: -1 | 1,
): OutputType[] | null {
  const groups = groupByStep(types);
  const group = groups.find((candidate) => candidate.step === output.step);
  if (!group) return null;
  const index = group.items.findIndex((candidate) => candidate.id === output.id);
  if (index < 0) return null;

  if (isAnyStepKind(output.kind)) {
    const neighbour = index + direction;
    if (neighbour >= 0 && neighbour < group.items.length) {
      swap(group.items, index, neighbour);
      return flatten(groups);
    }
    const stepIndex = STEP_ORDER.indexOf(output.step);
    const targetStep = STEP_ORDER[stepIndex + direction];
    if (!targetStep) return null;
    const target = groups.find((candidate) => candidate.step === targetStep);
    if (!target) return null;
    group.items.splice(index, 1);
    const moved = { ...output, step: targetStep };
    if (direction === 1) target.items.unshift(moved);
    else target.items.push(moved);
    return flatten(groups);
  }

  let cursor = index + direction;
  while (cursor >= 0 && cursor < group.items.length) {
    const candidate = group.items[cursor];
    if (
      candidate &&
      !isAnyStepKind(candidate.kind) &&
      OUTPUT_KIND_STEP[candidate.kind] === output.step
    ) {
      swap(group.items, index, cursor);
      return flatten(groups);
    }
    cursor += direction;
  }
  return null;
}

/**
 * The plan after one keyboard arrow move:
 * - Fixed-step kinds swap with their neighbour inside their own step.
 * - `'any'`-step kinds swap within the step and cross step boundaries at the start/end of a step.
 */
export function moveInKeyboard(
  types: readonly OutputType[],
  output: OutputType,
  direction: -1 | 1,
): OutputType[] | null {
  if (isAnyStepKind(output.kind)) {
    return moveInMenu(types, output, direction);
  }
  const groups = groupByStep(types);
  const group = groups.find((candidate) => candidate.step === output.step);
  if (!group) return null;
  const index = group.items.findIndex((candidate) => candidate.id === output.id);
  const neighbour = index + direction;
  if (index < 0 || neighbour < 0 || neighbour >= group.items.length) return null;
  swap(group.items, index, neighbour);
  return flatten(groups);
}

/** The plan after a drop, or `null` when the drop breaks the fixed-step rule. */
export function moveInDrop(
  types: readonly OutputType[],
  moved: OutputType,
  sourceStep: StepId,
  targetStep: StepId,
  targetIndex: number,
): OutputType[] | null {
  if (sourceStep !== targetStep && !isAnyStepKind(moved.kind)) return null;
  const groups = groupByStep(types);
  const source = groups.find((candidate) => candidate.step === sourceStep);
  const target = groups.find((candidate) => candidate.step === targetStep);
  if (!source || !target) return null;
  const index = source.items.findIndex((candidate) => candidate.id === moved.id);
  if (index < 0) return null;
  source.items.splice(index, 1);
  target.items.splice(targetIndex, 0, { ...moved, step: targetStep });
  return flatten(groups);
}

export function samePlanOrder(
  first: readonly OutputType[],
  second: readonly OutputType[],
): boolean {
  return (
    first.length === second.length &&
    first.every(
      (output, index) => output.id === second[index]?.id && output.step === second[index]?.step,
    )
  );
}

export function positionAnnouncement(types: readonly OutputType[], outputId: string): string {
  const moved = types.find((candidate) => candidate.id === outputId);
  if (!moved) return '';
  const stepItems = types.filter((candidate) => candidate.step === moved.step);
  const pos = stepItems.findIndex((candidate) => candidate.id === outputId) + 1;
  return `Moved ${moved.name} to position ${pos} of ${stepItems.length} in ${STEP_LABELS[moved.step]}.`;
}
