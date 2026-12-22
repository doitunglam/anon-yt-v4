import { afterEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '../../../../routeTree.gen';
import { UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';

/**
 * The sidebar `Series` row as the shell really mounts it (`REQ-series-ui-001` S3/S4/S5,
 * `REQ-series-ui-009.S3`, `REQ-series-ui-010.S1`).
 *
 * The row is a router link, so it is proved inside the real route tree rather than in isolation: a
 * link without a router has no href, and the disabled state is exactly the state that must keep its
 * tooltip reachable.
 */
const channel = makeDefaultChannelDetail({ id: 'ch_1', name: 'First channel' });

function renderShell(path: string) {
  const server = createFakeChannelServer([channel]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  renderWithProviders(<RouterProvider router={router} />, { client: server.client });
  return router;
}

const seriesRow = () => screen.findByRole(UI.seriesNav.role, { name: UI.seriesNav.name });

afterEach(() => localStorage.clear());

describe('Series sidebar row in the shell', () => {
  it('[REQ-series-ui-009.S3] explains a disabled row on focus and sends nothing on activation', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels');
    await screen.findByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
    // `/channels` is a prefix of a Series route, but a disabled row is never the current page.
    expect(await seriesRow()).not.toHaveAttribute('aria-current');
    // With no channel the row is disabled: no tooltip is open until the owner deliberately reaches it.
    expect(screen.queryByRole(UI.seriesNavNoChannel.role)).not.toBeInTheDocument();
    (await seriesRow()).focus();
    expect(await screen.findByRole(UI.seriesNavNoChannel.role)).toHaveTextContent(
      UI.seriesNavNoChannel.name,
    );
    await user.keyboard('{Enter}');
    expect(router.state.location.pathname).toBe('/channels');
  });

  it('[REQ-series-ui-010.S1] keeps the row on the 44px touch floor', async () => {
    renderShell('/channels/ch_1/series');
    // `mih={44}` is the app's single touch token for a sidebar row (RULE-responsive, ui-checklist B7).
    expect((await seriesRow()).getAttribute('style')).toContain('2.75rem');
  });

  it('[REQ-series-ui-001.S5] the Series row is the only active sidebar row on a series route', async () => {
    renderShell('/channels/ch_1/series');
    // Channels owns `/channels` but not the Series pages, so only Series is current (phase-2
    // answer 1: the Series row is the way back from a series).
    const channels = await screen.findByRole(UI.navChannelsLink.role, {
      name: UI.navChannelsLink.name,
    });
    expect(channels).not.toHaveAttribute('aria-current');
    expect(channels).not.toHaveAttribute('data-active');
    expect(await seriesRow()).toHaveAttribute('aria-current', 'page');
  });

  it('[REQ-series-ui-001.S3] never opens the tooltip while the row is enabled', async () => {
    const user = userEvent.setup();
    renderShell('/channels/ch_1/series');
    const row = await seriesRow();
    row.focus();
    await user.keyboard('{Tab}');
    expect(screen.queryByRole(UI.seriesNavNoChannel.role)).not.toBeInTheDocument();
    expect(within(row).queryByRole(UI.seriesNavNoChannel.role)).not.toBeInTheDocument();
  });
});
