import {
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  type NewItemDefaults,
  type UpdateNewItemDefaultsInput,
} from '@aio/contract';

export interface DefaultsDraft {
  language: string;
  episodesPerSeries: number | string;
}

export function validateEpisodesPerSeries(value: number | string): string | null {
  const count = Number(value);
  return Number.isInteger(count) &&
    count >= SERIES_EPISODE_COUNT_MIN &&
    count <= SERIES_EPISODE_COUNT_MAX
    ? null
    : `Enter a whole number from ${SERIES_EPISODE_COUNT_MIN} to ${SERIES_EPISODE_COUNT_MAX}`;
}

/** The values that differ from what is stored. */
export function changedDefaults(
  draft: DefaultsDraft,
  stored: NewItemDefaults,
): UpdateNewItemDefaultsInput {
  const count = draft.episodesPerSeries;
  return {
    ...(draft.language !== stored.language ? { language: draft.language } : {}),
    ...(count === '' || Number(count) !== stored.episodesPerSeries
      ? { episodesPerSeries: Number(count) }
      : {}),
  };
}

/** `Language set to French`, one part per saved value. */
export function savedDefaultsMessage(
  sent: UpdateNewItemDefaultsInput,
  saved: NewItemDefaults,
): string {
  return [
    sent.language !== undefined ? `Language set to ${saved.language}` : null,
    sent.episodesPerSeries !== undefined
      ? `Episodes per series set to ${saved.episodesPerSeries}`
      : null,
  ]
    .filter(Boolean)
    .join(', ');
}
