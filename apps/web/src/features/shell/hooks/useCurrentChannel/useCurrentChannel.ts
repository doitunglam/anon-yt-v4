import { useQueries, useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import type { ChannelSummary } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import {
  channelIdOf,
  readStoredChannelChoice,
  resolveCurrentChannelId,
} from '../../model/channelChoice';

export interface CurrentChannelState {
  /** The channel the header shows: the route's, else the restored pick, else `null`. */
  currentChannelId: string | null;
  /** The summary of that channel once the list has loaded, else `undefined`. */
  currentChannel: ChannelSummary | undefined;
  /** Every channel the switch can offer, empty until the list loads. */
  channels: ReadonlyArray<ChannelSummary>;
  /** True once the channel list has answered (loaded or failed), so the switch is never disabled by a pending read. */
  channelsLoaded: boolean;
  episodeTitle: string | undefined;
}

/**
 * The one "current channel" read in the shell (`REQ-channel-026.S11`, D15): the route's channel
 * wins, then the persisted dropdown pick while the server still lists it, else nothing.
 *
 * Phase 2's `Series` sidebar row reads this same hook, so "which channel is selected" never has two
 * implementations. The channel list is the same `orpc.channels.list` query the `/channels` page
 * reads, so opening both costs one request (`RULE-orpc-query`).
 */
export function useCurrentChannel(): CurrentChannelState {
  const { orpc } = useApi();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const channelsQuery = useQuery(orpc.channels.list.queryOptions());
  const episodeId = /^\/episodes\/([^/]+)/.exec(pathname)?.[1];
  const episodeQueries: ReturnType<typeof orpc.episodes.get.queryOptions>[] = [];
  if (episodeId) {
    episodeQueries.push(
      orpc.episodes.get.queryOptions({ input: { episodeId: decodeURIComponent(episodeId) } }),
    );
  }
  const [episodeQuery] = useQueries({ queries: episodeQueries });
  const channels: ReadonlyArray<ChannelSummary> = channelsQuery.data ?? [];

  const currentChannelId = resolveCurrentChannelId(
    channelIdOf(pathname) ?? episodeQuery?.data?.channelId ?? null,
    readStoredChannelChoice(),
    channels.map((channel) => channel.id),
  );

  return {
    currentChannelId,
    currentChannel: channels.find((channel) => channel.id === currentChannelId),
    channels,
    channelsLoaded: channelsQuery.isSuccess || channelsQuery.isError,
    episodeTitle: episodeQuery?.data?.title,
  };
}
