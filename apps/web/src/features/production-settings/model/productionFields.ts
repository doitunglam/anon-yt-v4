import {
  EPISODES_IN_PRODUCTION_LIMITS,
  REVIEW_ROUNDS_LIMITS,
  type ProductionSettings,
  type UpdateProductionSettingsInput,
} from '@aio/contract';
import { UI } from '../../../shared/ui';

export interface ProductionField {
  key: keyof ProductionSettings;
  label: string;
  /** A few words on what the value changes. */
  description: string;
  /** How the success toast names the value. */
  savedName: string;
  limits: { min: number; max: number; default: number };
}

export const PRODUCTION_FIELDS: readonly ProductionField[] = [
  {
    key: 'episodesInProduction',
    label: UI.episodesInProductionInput.name,
    description: 'Episodes made at the same time',
    savedName: 'Episodes in production',
    limits: EPISODES_IN_PRODUCTION_LIMITS,
  },
  {
    key: 'seriesPlanReviewRounds',
    label: UI.seriesPlanReviewRoundsInput.name,
    description: 'Checks and rewrites of a series plan',
    savedName: 'Series plan review rounds',
    limits: REVIEW_ROUNDS_LIMITS,
  },
  {
    key: 'playbookMoveReviewRounds',
    label: UI.playbookMoveReviewRoundsInput.name,
    description: 'Checks and rewrites of a playbook move',
    savedName: 'Playbook move review rounds',
    limits: REVIEW_ROUNDS_LIMITS,
  },
  {
    key: 'episodeReviewRounds',
    label: UI.episodeReviewRoundsInput.name,
    description: 'Checks and rewrites of each episode output',
    savedName: 'Episode review rounds',
    limits: REVIEW_ROUNDS_LIMITS,
  },
];

export type ProductionDraft = Record<keyof ProductionSettings, number | string>;

export const INITIAL_DRAFT = Object.fromEntries(
  PRODUCTION_FIELDS.map(({ key, limits }) => [key, limits.default]),
) as ProductionDraft;

export const VALIDATE_DRAFT = Object.fromEntries(
  PRODUCTION_FIELDS.map(({ key, limits: { min, max } }) => [
    key,
    (value: number | string) =>
      Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max
        ? null
        : `Enter a whole number from ${min} to ${max}`,
  ]),
);

/** The values the owner edited that differ from what is stored. */
export function changedSettings(
  draft: ProductionDraft,
  stored: ProductionSettings,
  edited: ReadonlySet<keyof ProductionSettings>,
): UpdateProductionSettingsInput {
  return Object.fromEntries(
    PRODUCTION_FIELDS.filter(
      ({ key }) => edited.has(key) && (draft[key] === '' || Number(draft[key]) !== stored[key]),
    ).map(({ key }) => [key, Number(draft[key])]),
  );
}

/** `Episode review rounds set to 2`, one part per saved value. */
export function savedMessage(
  sent: UpdateProductionSettingsInput,
  saved: ProductionSettings,
): string {
  return PRODUCTION_FIELDS.filter(({ key }) => sent[key] !== undefined)
    .map(({ key, savedName }) => `${savedName} set to ${saved[key]}`)
    .join(', ');
}
