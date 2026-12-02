import type { ReactNode } from 'react';
import { Button, Group, Stack, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconPlus } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../shared/api';
import { UI } from '../../shared/ui/test-ids';
import { ChannelsListSection } from './ChannelsListSection';
import { NewChannelModal, type NormalizedCreateForm } from './NewChannelModal';

export interface ChannelsListPageProps {
  onSelectChannel?: (channelId: string) => void;
  onChannelCreated?: (channelId: string) => void;
}

/**
 * The `/channels` overview (`REQ-channel-013`, `REQ-channel-037`, `docs/ui-guide.md` §12.6).
 *
 * One job per view: the owner scans channels at a glance and opens `NewChannelModal` from the
 * primary header CTA, the empty state, or the dashed grid-end card.
 */
export function ChannelsListPage({
  onSelectChannel,
  onChannelCreated,
}: ChannelsListPageProps): ReactNode {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const [createOpened, createModal] = useDisclosure(false);

  const channelsQuery = useQuery({
    queryKey: ['channels'],
    queryFn: () => client.channels.list(),
  });

  async function refreshList() {
    await queryClient.invalidateQueries({ queryKey: ['channels'] });
  }

  const headingId = 'channels-page-heading';

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
        <Title order={1} id={headingId}>
          {UI.channelsPageHeading.name}
        </Title>
        <Button
          variant="filled"
          leftSection={<IconPlus size={16} stroke={1.75} />}
          mih={{ base: 44, sm: 'auto' }}
          onClick={createModal.open}
        >
          {UI.newChannelButton.name}
        </Button>
      </Group>

      <ChannelsListSection
        headingId={headingId}
        channels={channelsQuery.data}
        isLoading={channelsQuery.isLoading}
        error={channelsQuery.isError ? channelsQuery.error : null}
        onSelectChannel={(channelId) => onSelectChannel?.(channelId)}
        onNewChannel={createModal.open}
      />

      <NewChannelModal
        opened={createOpened}
        onClose={createModal.close}
        createChannel={(form: NormalizedCreateForm, requestId: string) =>
          client.channels.create({ ...form, requestId })
        }
        onCreated={async (channelId) => {
          await refreshList();
          onChannelCreated?.(channelId);
        }}
        onFailed={refreshList}
      />
    </Stack>
  );
}
