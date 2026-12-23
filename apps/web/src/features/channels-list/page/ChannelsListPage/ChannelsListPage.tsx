import type { ReactNode } from 'react';
import { Button, Group, Stack, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { PlusIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useApi, useNewItemDefaults } from '../../../../shared/api';
import { UI } from '../../../../shared/ui';
import { ChannelsListSection } from '../../components/ChannelsListSection';
import { NewChannelModal } from '../../modals/NewChannelModal';
import { useChannelCreation } from '../../hooks/useChannelCreation';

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
  const { orpc } = useApi();
  const { createChannel, refreshList } = useChannelCreation();
  const { language } = useNewItemDefaults();
  const [createOpened, createModal] = useDisclosure(false);

  const channelsQuery = useQuery(orpc.channels.list.queryOptions());

  const headingId = 'channels-page-heading';

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
        <Title order={1} id={headingId}>
          {UI.channelsPageHeading.name}
        </Title>
        <Button
          variant="filled"
          leftSection={<PlusIcon size={16} />}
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
        defaultLanguage={language}
        opened={createOpened}
        onClose={createModal.close}
        createChannel={createChannel}
        onCreated={async (channelId) => {
          await refreshList();
          onChannelCreated?.(channelId);
        }}
        onFailed={refreshList}
      />
    </Stack>
  );
}
