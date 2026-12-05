import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '../routeTree.gen';
import { UI } from '../shared/ui';
import { createFakeChannelServer } from '../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../test/mock-api';
import { renderWithProviders } from '../test/render';

const first = makeDefaultChannelDetail({ id: 'ch_1', name: 'First channel' });
const second = makeDefaultChannelDetail({ id: 'ch_2', name: 'Second channel' });

function renderShell(path: string, channels = [first, second]) {
  const server = createFakeChannelServer(channels);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  renderWithProviders(<RouterProvider router={router} />, { client: server.client });
  return router;
}

const switcher = () =>
  screen.findByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
const shellHeader = () =>
  screen
    .getAllByRole(UI.appHeader.role)
    .find((banner) =>
      within(banner).queryByRole(UI.navBrandLink.role, { name: UI.navBrandLink.name }),
    )!;

afterEach(() => localStorage.clear());

describe('header channel switcher', () => {
  it('[REQ-series-ui-001.S3] disables Series without a selected channel and explains why on focus', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels', []);
    await switcher();
    const series = screen.getByRole('link', { name: 'Series' });
    expect(series).toHaveAttribute('aria-disabled', 'true');
    series.focus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Select a channel first');
    await user.keyboard('{Enter}');
    expect(router.state.location.pathname).toBe('/channels');
  });

  it('[REQ-series-ui-001.S4] links Series to the selected channel', async () => {
    const user = userEvent.setup();
    renderShell('/channels');
    await user.click(await switcher());
    await user.click(await screen.findByRole('option', { name: second.name }));
    expect(screen.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_2/series',
    );
  });

  it('[REQ-series-ui-001.S5] preserves the Series page when switching channels', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels/ch_1/series');
    await user.click(await switcher());
    await user.click(await screen.findByRole('option', { name: second.name }));
    expect(router.state.location.pathname).toBe('/channels/ch_2/series');
  });

  it('[REQ-series-ui-001.S5] does not put a Series section on channel detail', async () => {
    renderShell('/channels/ch_1');
    await screen.findByRole('heading', { name: first.name, level: 1 });
    expect(screen.queryByRole('heading', { name: 'Series' })).not.toBeInTheDocument();
  });
  it.each(['/channels', '/', '/channels/ch_1'])(
    '[REQ-channel-026.S9] [REQ-channel-026.S10] shows all channels on %s',
    async (path) => {
      const user = userEvent.setup();
      renderShell(path);
      await user.click(await switcher());
      for (const channel of [first, second]) {
        const option = UI.channelSwitcherOption(channel.name);
        expect(await screen.findByRole(option.role, { name: option.name })).toBeInTheDocument();
      }
      expect(within(shellHeader()).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    },
  );

  it('[REQ-channel-026.S9] channel detail owns a visually hidden heading outside the header', async () => {
    renderShell('/channels/ch_1');
    const heading = await screen.findByRole(UI.channelDetailHeading(first.name).role, {
      name: first.name,
      level: 1,
    });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(within(shellHeader()).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(heading).toHaveStyle({ position: 'absolute' });
  });

  it('[REQ-channel-026.S10] selects a channel from the list and navigates to detail', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels');
    await user.click(await switcher());
    const option = UI.channelSwitcherOption(second.name);
    await user.click(await screen.findByRole(option.role, { name: option.name }));
    expect(router.state.location.pathname).toBe('/channels/ch_2');
  });

  it('[REQ-channel-026.S11] restores a picked channel on Jobs and prefers the route', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels');
    await user.click(await switcher());
    const option = UI.channelSwitcherOption(second.name);
    await user.click(await screen.findByRole(option.role, { name: option.name }));
    await router.navigate({ to: '/' });
    expect(await switcher()).toHaveValue(second.name);
    await router.navigate({ to: '/channels/$channelId', params: { channelId: first.id } });
    expect(await switcher()).toHaveValue(first.name);
  });

  it('[REQ-channel-026.S11] ignores a persisted channel that no longer exists', async () => {
    const user = userEvent.setup();
    renderShell('/channels');
    await user.click(await switcher());
    const option = UI.channelSwitcherOption(second.name);
    await user.click(await screen.findByRole(option.role, { name: option.name }));
    cleanup();
    renderShell('/', [first]);
    const input = await switcher();
    await user.click(input);
    const remaining = UI.channelSwitcherOption(first.name);
    await screen.findByRole(remaining.role, { name: remaining.name });
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('placeholder', 'Select channel');
  });

  it.each([
    ['one', [first]],
    ['many', [first, second, makeDefaultChannelDetail({ id: 'ch_3', name: 'Third channel' })]],
  ])('[REQ-channel-026.S10] offers exactly %s channels', async (_label, channels) => {
    const user = userEvent.setup();
    renderShell('/channels', channels);
    await user.click(await switcher());
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(channels.length);
    for (const channel of channels) {
      expect(screen.getByRole('option', { name: channel.name })).toBeInTheDocument();
    }
  });

  it('[REQ-channel-026.S12] supports keyboard filtering and Escape', async () => {
    const user = userEvent.setup();
    renderShell('/channels');
    const input = await switcher();
    input.focus();
    await user.keyboard('{Enter}Second');
    expect(
      await screen.findByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-026.S13] disables the empty selector with a placeholder', async () => {
    renderShell('/channels', []);
    const input = await switcher();
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('placeholder', 'Select channel');
  });
});
