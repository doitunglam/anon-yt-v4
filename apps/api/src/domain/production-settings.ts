import {
  EPISODES_IN_PRODUCTION_LIMITS,
  REVIEW_ROUNDS_LIMITS,
  type ProductionSettings,
  type UpdateProductionSettingsInput,
} from '@aio/contract';

const LIMITS = {
  episodesInProduction: EPISODES_IN_PRODUCTION_LIMITS,
  seriesPlanReviewRounds: REVIEW_ROUNDS_LIMITS,
  playbookMoveReviewRounds: REVIEW_ROUNDS_LIMITS,
  episodeReviewRounds: REVIEW_ROUNDS_LIMITS,
} as const;

const KEYS = Object.keys(LIMITS) as Array<keyof ProductionSettings>;

export const DEFAULT_PRODUCTION_SETTINGS: ProductionSettings = {
  episodesInProduction: EPISODES_IN_PRODUCTION_LIMITS.default,
  seriesPlanReviewRounds: REVIEW_ROUNDS_LIMITS.default,
  playbookMoveReviewRounds: REVIEW_ROUNDS_LIMITS.default,
  episodeReviewRounds: REVIEW_ROUNDS_LIMITS.default,
};

/**
 * The settings after `patch`: unsent values stay. Throws `ValidationError` when the patch holds no
 * setting or a value outside its range.
 */
export function mergeProductionSettings(
  current: ProductionSettings,
  patch: UpdateProductionSettingsInput,
  ValidationError: new (message: string) => Error,
): ProductionSettings {
  const next = { ...current };
  let sent = 0;
  for (const key of KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    const { min, max } = LIMITS[key];
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new ValidationError(`${key} must be an integer ${min}..${max}`);
    }
    next[key] = value;
    sent += 1;
  }
  if (sent === 0) throw new ValidationError('Send at least one setting');
  return next;
}
