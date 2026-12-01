import type { ReactNode } from 'react';
import { Stack, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../shared/api';
import { MantineScope } from '../../shared/ui/MantineScope';
import { UI } from '../../shared/ui/test-ids';
import { ChannelsListSection } from './ChannelsListSection';
import { NewChannelCard, type NormalizedCreateForm } from './NewChannelCard';

export interface ChannelsListPageProps {
  onSelectChannel?: (channelId: string) => void;
  onChannelCreated?: (channelId: string) => void;
}

/**
 * The `/channels` overview (REQ-channel-013, docs/ui-guide.md §1–§4).
 *
 * One job per view: the owner reads the channels at a glance and creates one. The page owns the
 * list query and the two callbacks the route uses; the create form and the list live in their own
 * card components, and a channel's detail opens one layer down on its own route.
 */
export function ChannelsListPage({
  onSelectChannel,
  onChannelCreated,
}: ChannelsListPageProps): ReactNode {
  const { client } = useApi();
  const queryClient = useQueryClient();

  const channelsQuery = useQuery({
    queryKey: ['channels'],
    queryFn: () => client.channels.list(),
  });

  async function refreshList() {
    await queryClient.invalidateQueries({ queryKey: ['channels'] });
  }

  return (
    <MantineScope>
      <Stack gap="lg">
        <Title order={1} size="h2">
          {UI.channelsPageHeading.name}
        </Title>

        <NewChannelCard
          createChannel={(form: NormalizedCreateForm, requestId: string) =>
            client.channels.create({ ...form, requestId })
          }
          onCreated={async (channelId) => {
            await refreshList();
            onChannelCreated?.(channelId);
          }}
          onFailed={refreshList}
        />

        <ChannelsListSection
          headingId="channels-list-heading"
          channels={channelsQuery.data}
          isLoading={channelsQuery.isLoading}
          error={channelsQuery.isError ? channelsQuery.error : null}
          onSelectChannel={(channelId) => onSelectChannel?.(channelId)}
        />
      </Stack>
    </MantineScope>
  );
}
