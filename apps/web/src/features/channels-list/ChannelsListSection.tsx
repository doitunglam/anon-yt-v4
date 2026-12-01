import { Alert, Box, Paper, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core';
import type { ChannelSummary } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { ChannelCard } from './ChannelCard';

export interface ChannelsListSectionProps {
  headingId: string;
  channels: ChannelSummary[] | undefined;
  isLoading: boolean;
  error: unknown;
  onSelectChannel: (channelId: string) => void;
}

/** The server's reason, or a stated fallback when the rejection carries none (ui-checklist D3). */
function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unknown error';
}

/**
 * The Channels section of `/channels` (REQ-channel-013.S1, docs/ui-guide.md §4 "Required states").
 *
 * Every list state names what is true and what is next: a skeleton that keeps the card shape, the
 * server's reason in an `Alert`, or an empty `Paper` that points at the creation form above. The
 * cards themselves are scannable summaries; a channel's detail opens one layer down. The section is
 * a group, never a card, so no card is nested inside another (ui-checklist B1).
 */
export function ChannelsListSection({
  headingId,
  channels,
  isLoading,
  error,
  onSelectChannel,
}: ChannelsListSectionProps): React.ReactNode {
  return (
    <Box component="section" aria-labelledby={headingId}>
      <Stack gap="md">
        <Title order={2} size="h4" id={headingId}>
          {UI.channelsListHeading.name}
        </Title>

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
            <Stack align="center" gap="xs">
              <Text size="sm" c="dimmed">
                No channels yet. Create one above to get started.
              </Text>
            </Stack>
          </Paper>
        ) : null}

        {channels && channels.length > 0 ? (
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            {channels.map((channel) => (
              <ChannelCard key={channel.id} channel={channel} onSelect={onSelectChannel} />
            ))}
          </SimpleGrid>
        ) : null}
      </Stack>
    </Box>
  );
}
