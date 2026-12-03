import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChannelDetail } from '@aio/contract';
import { useApi } from './ApiProvider';

/** The single owner of channel cache updates, refreshes, and invalidations. */
export function useChannelCache() {
  const queryClient = useQueryClient();
  const { orpc } = useApi();

  const apply = useCallback(
    async (channelId: string, updated: ChannelDetail) => {
      const queryKey = orpc.channels.get.key({ type: 'query', input: { channelId } });
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, updated);
      void queryClient.invalidateQueries({
        queryKey: orpc.channels.list.key({ type: 'query' }),
        exact: true,
      });
    },
    [queryClient, orpc],
  );
  const get = useCallback(
    (channelId: string) =>
      queryClient.getQueryData<ChannelDetail>(
        orpc.channels.get.key({ type: 'query', input: { channelId } }),
      ),
    [queryClient, orpc],
  );
  const refresh = useCallback(
    (channelId: string) =>
      queryClient.fetchQuery(
        orpc.channels.get.queryOptions({ input: { channelId }, staleTime: 0 }),
      ),
    [queryClient, orpc],
  );
  const invalidateChannel = useCallback(
    (channelId: string) =>
      queryClient.invalidateQueries({
        queryKey: orpc.channels.get.key({ type: 'query', input: { channelId } }),
        exact: true,
      }),
    [queryClient, orpc],
  );
  const invalidateList = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: orpc.channels.list.key({ type: 'query' }),
        exact: true,
      }),
    [queryClient, orpc],
  );
  const invalidateAll = useCallback(
    () => queryClient.invalidateQueries({ queryKey: orpc.channels.key() }),
    [queryClient, orpc],
  );
  return { apply, get, refresh, invalidateChannel, invalidateList, invalidateAll };
}
