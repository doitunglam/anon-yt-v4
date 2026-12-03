import type { ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import type { ChannelSummary } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { ChannelCard } from '../ChannelCard';
import classes from './ChannelsListSection.module.css';

export interface ChannelsListSectionProps {
  headingId: string;
  channels: ChannelSummary[] | undefined;
  isLoading: boolean;
  error: unknown;
  onSelectChannel: (channelId: string) => void;
  onNewChannel: () => void;
}

/** The server's reason, or a stated fallback when the rejection carries none (ui-checklist D3). */
function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unknown error';
}

/**
 * The Channels grid of `/channels` (`REQ-channel-013.S1`, `REQ-channel-037.S1`, `docs/ui-guide.md`
 * §4 & §12.6).
 *
 * Renders the loading skeleton, error alert, empty state (`"No channels yet"` + single primary
 * `"New channel"` button), or responsive 1–2 column grid of Studio desk cards ending with the
 * dashed `"New channel"` card — with no redundant `<h2>` heading.
 */
export function ChannelsListSection({
  headingId,
  channels,
  isLoading,
  error,
  onSelectChannel,
  onNewChannel,
}: ChannelsListSectionProps): ReactNode {
  return (
    <Box component="section" aria-labelledby={headingId}>
      {isLoading ? (
        <Stack gap="sm" data-testid={TID.channelsLoadingSkeleton}>
          <Text size="sm" c="dimmed">
            Loading channels…
          </Text>
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            {[0, 1].map((index) => (
              <Stack key={index} gap="xs">
                <Skeleton height={24} width="60%" radius="sm" />
                <Skeleton height={16} radius="sm" />
                <Skeleton height={12} width="80%" radius="sm" />
              </Stack>
            ))}
          </SimpleGrid>
        </Stack>
      ) : null}

      {error ? (
        <Alert
          color="red"
          variant="light"
          title="Load failed"
          data-testid={TID.channelsLoadErrorAlert}
        >
          Failed to load channels: {errorMessage(error)}
        </Alert>
      ) : null}

      {channels && channels.length === 0 && !error ? (
        <Paper withBorder p="lg" data-testid={TID.channelsEmptyState}>
          <Stack align="center" gap="sm">
            <Text size="sm" c="dimmed">
              No channels yet
            </Text>
            <Button
              variant="light"
              leftSection={<IconPlus size={16} stroke={1.75} />}
              mih={{ base: 44, sm: 'auto' }}
              onClick={onNewChannel}
            >
              {UI.newChannelButton.name}
            </Button>
          </Stack>
        </Paper>
      ) : null}

      {channels && channels.length > 0 ? (
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
          {channels.map((channel) => (
            <ChannelCard key={channel.id} channel={channel} onSelect={onSelectChannel} />
          ))}
          <UnstyledButton
            type="button"
            className={`mantine-focus-auto ${classes.newChannelCard}`}
            onClick={onNewChannel}
          >
            <IconPlus size={18} stroke={1.75} aria-hidden />
            <Text component="span" size="sm" fw={600}>
              {UI.newChannelButton.name}
            </Text>
          </UnstyledButton>
        </SimpleGrid>
      ) : null}
    </Box>
  );
}
