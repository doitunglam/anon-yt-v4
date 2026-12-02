import type { FieldLevel, StepId } from '@aio/contract';

// `plural` lives in `shared/ui` because the list cards render the same counts; it is re-exported
// here so the detail feature's own modules keep one import for their labels and their count copy.
export { plural } from '../../shared/ui/plural';

/** The five pipeline steps in order, named as the owner sees them. */
export const STEP_LABELS: Record<StepId, string> = {
  topic: 'Topic',
  investigation: 'Investigation',
  script: 'Script',
  material: 'Material',
  assembly: 'Assembly',
};

/** The three custom-field levels, in the order the Custom Fields modal lists them. */
export const LEVEL_TABS: ReadonlyArray<{ id: FieldLevel; label: string }> = [
  { id: 'channel', label: 'Channel' },
  { id: 'series', label: 'Series' },
  { id: 'episode', label: 'Episode' },
];
