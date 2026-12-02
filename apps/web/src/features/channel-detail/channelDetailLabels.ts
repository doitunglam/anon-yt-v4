import type {
  Approver,
  ChannelDetail,
  FieldLevel,
  OutputKindId,
  OutputType,
  SalvageMode,
  StepId,
  StepReviewMode,
} from '@aio/contract';
import { plural } from '../../shared/ui/plural';

// `plural` lives in `shared/ui` because the list cards render the same counts; it is re-exported
// here so the detail feature's own modules keep one import for their labels and their count copy.
export { plural };

/** The five pipeline steps in order, named as the owner sees them. */
export const STEP_LABELS: Record<StepId, string> = {
  topic: 'Topic',
  investigation: 'Investigation',
  script: 'Script',
  material: 'Material',
  assembly: 'Assembly',
};

/** Display labels for every output kind, matching `apps/api/src/domain/output-kinds.ts`. */
export const OUTPUT_KIND_LABELS: Record<OutputKindId, string> = {
  'series-plan': 'Series plan',
  'fact-sheet': 'Fact sheet',
  clippings: 'Clippings',
  script: 'Script',
  'voice-over': 'Voice-over',
  'shot-list': 'Shot list',
  moves: 'Moves',
  'cut-renders': 'Cut renders',
  video: 'Video',
  package: 'Package',
  thumbnail: 'Thumbnail',
  shorts: 'Shorts',
  document: 'Document',
  fields: 'Fields',
};

/** The three custom-field levels, in the order the Custom Fields modal lists them. */
export const LEVEL_TABS: ReadonlyArray<{ id: FieldLevel; label: string }> = [
  { id: 'channel', label: 'Channel' },
  { id: 'series', label: 'Series' },
  { id: 'episode', label: 'Episode' },
];

const ORDINAL_WORDS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
] as const;

export function ordinalWord(position: number): string {
  return ORDINAL_WORDS[position - 1] ?? `#${position}`;
}

export function reviewPausesSummary(count: number): string {
  return count === 0 ? 'No review pauses' : plural(count, 'review pause');
}

export function salvageToastMessage(salvage: SalvageMode): string {
  return salvage === 'ai'
    ? 'Failed outputs are repaired by an agent. You only hear about one if the repair fails too.'
    : 'Failed outputs now wait for you. An episode stops at the failing output until you fix it.';
}

export function stepReviewToastMessage(
  channel: ChannelDetail,
  step: StepId,
  mode: StepReviewMode,
): string {
  const stepLabel = STEP_LABELS[step];
  const pauseCount = channel.reviewMap.steps.filter((item) => item.mode === 'owner').length;
  const pauseSummary =
    pauseCount === 0
      ? 'No review pauses per episode.'
      : `${plural(pauseCount, 'review pause')} per episode.`;
  return mode === 'owner'
    ? `Episodes now wait for you after ${stepLabel}. ${pauseSummary}`
    : `Episodes no longer wait after ${stepLabel}. ${pauseSummary}`;
}

export function actorToastMessage(outputName: string, approver: Approver): string {
  return approver === 'owner'
    ? `You now sign off on ${outputName}. It joins your review when its step pauses.`
    : `An agent now signs off on ${outputName}. It no longer appears in your reviews.`;
}

export function addedOutputToastMessage(name: string, step: StepId): string {
  const stepLabel = STEP_LABELS[step];
  return `Added ${name} to ${stepLabel}. Applies to episodes that have not reached ${stepLabel} yet.`;
}

/** The toast after `Undo` puts a removed output back (`RULE-explain` rung 5). */
export function restoredOutputToastMessage(name: string, step: StepId): string {
  return `${name} is back in ${STEP_LABELS[step]}.`;
}

/** The toast after `Series and episode fields` saves. */
export const SERIES_EPISODE_FIELDS_SAVED_TOAST =
  'Series and episode fields saved. New series and episodes ask for them.';

export function removedOutputToastMessage(name: string): string {
  return `Removed ${name}. Episodes stop producing it from the next run.`;
}

export function editedOutputBriefToastMessage(name: string, step: StepId): string {
  return `${name} brief saved. Applies to episodes that have not reached ${STEP_LABELS[step]} yet.`;
}

export function reorderToastMessage(types: readonly OutputType[], movedId: string): string {
  const moved = types.find((candidate) => candidate.id === movedId);
  if (!moved) return 'Output plan saved';
  const stepItems = types.filter((candidate) => candidate.step === moved.step);
  const index = stepItems.findIndex((candidate) => candidate.id === movedId);
  if (index < 0) return 'Output plan saved';

  const stepLabel = STEP_LABELS[moved.step];
  const prev = index > 0 ? stepItems[index - 1] : undefined;
  const next = index < stepItems.length - 1 ? stepItems[index + 1] : undefined;
  const placement = prev
    ? `After ${prev.name}${next ? `, before ${next.name}` : ''}. `
    : next
      ? `Before ${next.name}. `
      : '';

  return `${moved.name} is now made ${ordinalWord(index + 1)} in ${stepLabel}. ${placement}Applies to episodes that have not reached ${stepLabel} yet.`;
}
