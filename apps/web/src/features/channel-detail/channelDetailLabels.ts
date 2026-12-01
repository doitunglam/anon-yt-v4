import type { FieldLevel, StepId } from '@aio/contract';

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

/** `1 output` / `2 outputs` — never `1 outputs`. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
