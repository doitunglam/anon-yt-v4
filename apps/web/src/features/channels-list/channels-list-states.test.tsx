import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { TID, UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { createMockApiClient } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelsListPage } from './ChannelsListPage';

/**
 * The three list states of `/channels` (REQ-channel-013.S1, docs/ui-guide.md §4 "Required
 * states"), read through the identities the registry gives them, so a state is never a blank box
 * and its accessible shape stays stable while the data arrives or fails.
 */
function renderChannelsList(client: ReturnType<typeof createMockApiClient>['client']) {
  return renderWithProviders(<ChannelsListPage />, { client });
}

const listHeading = () =>
  screen.getByRole(UI.channelsListHeading.role, {
    name: UI.channelsListHeading.name,
    level: 2,
  });

describe('ChannelsListPage list states', () => {
  it('[REQ-channel-013.S1] a pending list shows its skeleton under the Channels list heading', async () => {
    const { client } = createMockApiClient({ channelsList: () => new Promise(() => {}) });

    renderChannelsList(client);

    expect(await screen.findByTestId(TID.channelsLoadingSkeleton)).toBeInTheDocument();
    expect(listHeading()).toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelsEmptyState)).not.toBeInTheDocument();
  });

  it('[REQ-channel-013.S1] a failed list names what failed under the Channels list heading', async () => {
    const { client } = createMockApiClient({
      channelsList: () => Promise.reject(new Error('API is unreachable')),
    });

    renderChannelsList(client);

    const alert = await screen.findByTestId(TID.channelsLoadErrorAlert);
    expect(alert).toHaveTextContent('Failed to load channels: API is unreachable');
    expect(listHeading()).toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelsLoadingSkeleton)).not.toBeInTheDocument();
  });

  it('[REQ-channel-013.S1] an empty list shows its empty state instead of a blank box', async () => {
    const server = createFakeChannelServer([]);

    renderChannelsList(server.client);

    expect(await screen.findByTestId(TID.channelsEmptyState)).toBeInTheDocument();
    expect(
      screen.getByText('No channels yet. Create one above to get started.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelCard)).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelsLoadErrorAlert)).not.toBeInTheDocument();
  });
});
