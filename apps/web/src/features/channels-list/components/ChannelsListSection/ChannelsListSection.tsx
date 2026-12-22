import type { ReactNode } from 'react';
import { Alert, Box } from '@mantine/core';
import type { ChannelSummary } from '@aio/contract';
import { EntityCardGrid, EntityListEmpty, EntityListLoading, TID, UI } from '../../../../shared/ui';
import { ChannelCard } from '../ChannelCard';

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
        <EntityListLoading label="Loading channels…" testId={TID.channelsLoadingSkeleton} />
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
        <EntityListEmpty
          message="No channels yet"
          newLabel={UI.newChannelButton.name}
          onNew={onNewChannel}
          testId={TID.channelsEmptyState}
        />
      ) : null}

      {channels && channels.length > 0 ? (
        <EntityCardGrid newLabel={UI.newChannelButton.name} onNew={onNewChannel}>
          {channels.map((channel) => (
            <ChannelCard key={channel.id} channel={channel} onSelect={onSelectChannel} />
          ))}
        </EntityCardGrid>
      ) : null}
    </Box>
  );
}
