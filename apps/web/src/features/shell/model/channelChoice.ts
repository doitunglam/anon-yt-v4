/**
 * The channel switcher's pure rules (D15, `REQ-channel-026` S10/S11): which channel the header
 * shows, where a pick goes, and how the last pick survives a reload. No React and no router here,
 * so the shell, the route composition and phase 2's Series sidebar row share one set of rules.
 */

import {
  channelHref,
  isSeriesRoute,
  seriesListHref,
} from '../../../shared/navigation';

/** The browser key the last dropdown pick is persisted under (`REQ-channel-026.S11`). */
const STORAGE_KEY = 'aio-channel-switcher-choice';

export { channelIdOf } from '../../../shared/navigation';

/**
 * The last channel picked in the dropdown, or `null` when nothing was picked yet or the browser
 * refuses storage (private mode). The stored id is only a candidate: the caller ignores one the
 * server no longer lists (`REQ-channel-026.S11`).
 */
export function readStoredChannelChoice(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // No storage available: the switcher still works for this visit, it just cannot remember.
    return null;
  }
}

/** Persists the dropdown choice for the next visit (`REQ-channel-026.S11`). */
export function storeChannelChoice(channelId: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, channelId);
  } catch {
    // No storage available: the current visit still shows the choice.
  }
}

/**
 * The channel the header shows (`REQ-channel-026.S11`): the route's channel wins; otherwise the
 * last dropdown pick, but only while the server still lists it. `null` shows the placeholder.
 */
export function resolveCurrentChannelId(
  routeChannelId: string | null,
  storedChannelId: string | null,
  existingChannelIds: ReadonlyArray<string>,
): string | null {
  if (routeChannelId !== null) return routeChannelId;
  if (storedChannelId !== null && existingChannelIds.includes(storedChannelId)) {
    return storedChannelId;
  }
  return null;
}

/** True on the Series list (`/channels/$channelId/series`) and any series under it (`REQ-series-ui-001`). */
export { isSeriesRoute };

/** The Series list of one channel (`REQ-series-013`, REQ-series-ui-001.S4). */
export { seriesListHref as seriesHrefFor };

/**
 * Where a pick goes (`REQ-channel-026.S10`, D15, `REQ-series-ui-001.S5`): switching channels keeps
 * the page kind. A Series route (`list` or `detail`) stays on the Series list of the picked
 * channel, because a series belongs to the channel it was planned under; every other channel route
 * opens that channel's detail.
 */
export function channelHrefFor(channelId: string, pathname: string | null = null): string {
  if (pathname !== null && isSeriesRoute(pathname)) return seriesListHref(channelId);
  return channelHref(channelId);
}

/** The accessible name of the one header control (`REQ-channel-026.S9`). */
export const CHANNEL_SWITCHER_NAME = 'Channel';

/** What the control says before a channel is selected (`REQ-channel-026.S9`). */
export const CHANNEL_SWITCHER_PLACEHOLDER = 'Select channel';
