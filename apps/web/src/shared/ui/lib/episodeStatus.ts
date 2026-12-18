import type { EpisodeStatus } from '@aio/contract';

/**
 * The one episode-status vocabulary (`P4-R2`, `REQ-video-ui-003` M2, `RULE-token-forms`).
 *
 * `PlannedEpisodesCard` and `EpisodeDetailPage` show the same dot-form pill, so an episode can never
 * read `Held for review` on one surface and `Waiting for review` on the other, and a waiting episode
 * carries one pill (`Waiting · 2nd in line`), never two badges. Pure data with no React import,
 * exported through the `shared/ui` barrel like `seriesStatus`.
 */
export const EPISODE_STATUS_LABELS: Record<EpisodeStatus, string> = {
  planned: 'Planned',
  scripting: 'Scripting',
  waiting: 'Waiting',
  producing: 'Producing',
  held: 'Waiting for review',
  failed: 'Failed',
  cancelled: 'Cancelled',
  done: 'Done',
};

/** The palette role of each status dot (`docs/ui-guide.md` §2), never a raw colour. */
export const EPISODE_STATUS_COLORS: Record<EpisodeStatus, string> = {
  planned: 'gray',
  scripting: 'cobalt',
  waiting: 'yellow',
  producing: 'cobalt',
  held: 'yellow',
  failed: 'red',
  cancelled: 'gray',
  done: 'teal',
};

/** `1st`, `2nd`, `3rd`, `4th`, `11th`, `12th`, `13th`, `21st`, … */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

/** The pill's word: a waiting episode names its place in line when the server knows it. */
export function episodeStatusLabel(episode: {
  status: EpisodeStatus;
  linePosition?: number | null;
}): string {
  if (episode.status === 'waiting' && typeof episode.linePosition === 'number') {
    return `Waiting · ${ordinal(episode.linePosition)} in line`;
  }
  return EPISODE_STATUS_LABELS[episode.status];
}
