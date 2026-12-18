import { expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelSwitcher } from './ChannelSwitcher';

it('[REQ-channel-026.S6] unmounts channel options while the switcher is closed', async () => {
  const channel = makeDefaultChannelDetail({ id: 'ch_1', name: 'First channel' });
  const server = createFakeChannelServer([channel]);
  renderWithProviders(<ChannelSwitcher currentChannelId={null} onSelectChannel={vi.fn()} />, {
    client: server.client,
  });
  const input = await screen.findByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  expect(screen.queryAllByRole('option', { hidden: true })).toHaveLength(0);
  fireEvent.click(input);
  expect(
    await screen.findByRole(UI.channelSwitcherOption(channel.name).role, { name: channel.name }),
  ).toBeInTheDocument();
  fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
  expect(screen.queryAllByRole('option', { hidden: true })).toHaveLength(0);
});
