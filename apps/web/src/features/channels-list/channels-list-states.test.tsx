import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { TID, UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { createMockApiClient } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelsListPage } from './ChannelsListPage';

/**
 * The three list states of `/channels` (REQ-channel-013.S1, REQ-channel-037.S1, docs/ui-guide.md
 * §4 & §12.6), read through the identities the registry gives them, so a state is never a blank
 * box, there is one `<h1>` `"Channels"` with no redundant `<h2>`, and creation opens in a Modal.
 */
function renderChannelsList(client: ReturnType<typeof createMockApiClient>['client']) {
  return renderWithProviders(<ChannelsListPage />, { client });
}

const pageHeading = () =>
  screen.getByRole(UI.channelsPageHeading.role, {
    name: UI.channelsPageHeading.name,
    level: 1,
  });

describe('ChannelsListPage list states', () => {
  it('[REQ-channel-013.S1] a pending list shows its skeleton under the Channels list heading', async () => {
    const { client } = createMockApiClient({ channelsList: () => new Promise(() => {}) });

    renderChannelsList(client);

    expect(await screen.findByTestId(TID.channelsLoadingSkeleton)).toBeInTheDocument();
    expect(pageHeading()).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: UI.channelsPageHeading.name }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelsEmptyState)).not.toBeInTheDocument();
  });

  it('[REQ-channel-013.S1] a failed list names what failed under the Channels list heading', async () => {
    const { client } = createMockApiClient({
      channelsList: () => Promise.reject(new Error('API is unreachable')),
    });

    renderChannelsList(client);

    const alert = await screen.findByTestId(TID.channelsLoadErrorAlert);
    expect(alert).toHaveTextContent('Failed to load channels: API is unreachable');
    expect(pageHeading()).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: UI.channelsPageHeading.name }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelsLoadingSkeleton)).not.toBeInTheDocument();
  });

  it('[REQ-channel-013.S1] an empty list shows its empty state instead of a blank box', async () => {
    const server = createFakeChannelServer([]);

    renderChannelsList(server.client);

    const empty = await screen.findByTestId(TID.channelsEmptyState);
    expect(empty).toHaveTextContent('No channels yet');
    expect(
      within(empty).getByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelCard)).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.channelsLoadErrorAlert)).not.toBeInTheDocument();
  });
});
