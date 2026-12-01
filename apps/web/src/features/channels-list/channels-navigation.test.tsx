import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '../../routeTree.gen';
import { UI } from '../../shared/ui/test-ids';
import { createMockApiClient } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';

/**
 * The primary navigation of the app shell (REQ-channel-026.S2, specs/changes/channel/ui-ids.md):
 * the shell renders `/channels` and `/` under the one registered name each link has, so a route is
 * reachable by keyboard and by assistive technology alone.
 *
 * The real route tree is mounted, so both links are the shell's own components navigating the
 * app's router — not a stand-in for them.
 */
function renderApp(path = '/channels') {
  const { client } = createMockApiClient();
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  renderWithProviders(<RouterProvider router={router} />, { client });
  return router;
}

const channelsLink = () =>
  screen.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name });
const jobsLink = () => screen.getByRole(UI.navJobsLink.role, { name: UI.navJobsLink.name });

describe('app shell primary navigation', () => {
  it('[REQ-channel-026.S2] each primary navigation link carries its registered name and route', async () => {
    const user = userEvent.setup();
    const router = renderApp('/channels');

    expect(
      await screen.findByRole('heading', { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeInTheDocument();
    expect(channelsLink()).toHaveAttribute('href', '/channels');
    expect(jobsLink()).toHaveAttribute('href', '/');

    await user.click(jobsLink());
    expect(router.state.location.pathname).toBe('/');

    await user.click(channelsLink());
    expect(router.state.location.pathname).toBe('/channels');
  });
});
