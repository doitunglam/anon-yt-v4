import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { TID, UI } from '../../shared/ui/test-ids';
import { createMockApiClient } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

/**
 * The read states of `/channels/$channelId` name themselves: a skeleton while the channel is being
 * read, and an alert carrying the server's reason when the read fails (REQ-channel-014.S1).
 */
describe('ChannelDetailPage read states', () => {
  it('[REQ-channel-014.S1] shows the loading skeleton, then the channel', async () => {
    const { client } = createMockApiClient({ channelsGet: () => new Promise(() => {}) });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });

    expect(await screen.findByText('Loading channel…')).toBeInTheDocument();
    expect(screen.getByTestId(TID.channelDetailLoading)).toBeInTheDocument();
    expect(
      screen.queryByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-014.S1] shows the load error alert with the server reason', async () => {
    const { client } = createMockApiClient({
      channelsGet: () => Promise.reject(new Error('API is unreachable')),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });

    const alert = await screen.findByTestId(TID.channelLoadErrorAlert);
    expect(alert).toHaveTextContent('Failed to load channel: API is unreachable');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId(TID.channelNotFoundAlert)).not.toBeInTheDocument();
  });
});
