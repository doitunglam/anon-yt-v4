/**
 * The channel-scoped route paths, in one place (`REQ-channel-026.S10`, `REQ-series-ui-001`).
 *
 * The shell's Channel switcher, the sidebar's `Series` row and the Series list's rows all need to
 * say "this channel's detail" or "this channel's Series page". A feature never imports another
 * feature, so the patterns live here in `shared/` and every caller reads them instead of writing
 * its own `/channels/...` string. Pure string helpers — no React, no router.
 */

/** The channel detail page (`REQ-channel-026.S9`). */
export function channelHref(channelId: string): string {
  return `/channels/${encodeURIComponent(channelId)}`;
}

/** One channel's Series list (`REQ-series-013`). */
export function seriesListHref(channelId: string): string {
  return `${channelHref(channelId)}/series`;
}

/** One series' detail page (`REQ-series-014`). */
export function seriesDetailHref(channelId: string, seriesId: string): string {
  return `${seriesListHref(channelId)}/${encodeURIComponent(seriesId)}`;
}

/** The channel id of a `/channels/$channelId` route (or any route under it), else `null`. */
export function channelIdOf(pathname: string): string | null {
  const match = /^\/channels\/([^/]+)/.exec(pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/** True on a channel's Series list and on any series under it (`REQ-series-ui-001.M1`). */
export function isSeriesRoute(pathname: string): boolean {
  return /^\/channels\/[^/]+\/series(?:\/|$)/.test(pathname);
}

/** The global Playbook library page (`REQ-playbook-ui-001.M1`). */
export function playbookListHref(): string {
  return '/playbook';
}

/** One move's detail page (`REQ-playbook-ui-001.M4`). */
export function playbookDetailHref(moveId: string): string {
  return `${playbookListHref()}/${encodeURIComponent(moveId)}`;
}

/** True on the Playbook library and on any move detail under it (`REQ-playbook-ui-001.M1`). */
export function isPlaybookRoute(pathname: string): boolean {
  return /^\/playbook(?:\/|$)/.test(pathname);
}

/** One episode's detail page (`REQ-video-018` M3, `P4-R1`). */
export function episodeDetailHref(episodeId: string): string {
  return `/episodes/${encodeURIComponent(episodeId)}`;
}

/** True on an episode detail route (`REQ-video-ui-001`). */
export function isEpisodeRoute(pathname: string): boolean {
  return /^\/episodes\/[^/]+(?:\/|$)/.test(pathname);
}

/** The global Production settings page (`REQ-video-ui-001`, `REQ-video-ui-009`). */
export function settingsHref(): string {
  return '/settings';
}

/** True on the Production settings route (`REQ-video-ui-001.S1`). */
export function isSettingsRoute(pathname: string): boolean {
  return /^\/settings(?:\/|$)/.test(pathname);
}
