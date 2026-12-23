import { z } from 'zod';
import {
  SERIES_EPISODE_COUNT_DEFAULT,
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
} from './series-schemas.js';

/** What a new channel or series starts with when its creator names no value. */
export const NewItemDefaultsSchema = z.object({
  language: z.string().trim().min(1).max(60),
  episodesPerSeries: z.number().int().min(SERIES_EPISODE_COUNT_MIN).max(SERIES_EPISODE_COUNT_MAX),
});

export type NewItemDefaults = z.infer<typeof NewItemDefaultsSchema>;

/** The values until the owner changes them. */
export const NEW_ITEM_DEFAULTS: Readonly<NewItemDefaults> = {
  language: 'English',
  episodesPerSeries: SERIES_EPISODE_COUNT_DEFAULT,
};

/** Only the changed values are sent; at least one is required. */
export const UpdateNewItemDefaultsInputSchema = NewItemDefaultsSchema.partial().refine(
  (input) => Object.values(input).some((value) => value !== undefined),
  { message: 'Send at least one setting' },
);

export type UpdateNewItemDefaultsInput = z.infer<typeof UpdateNewItemDefaultsInputSchema>;
