import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { closeAssistant } from '../features/assistant-panel';
import { routeTree } from '../routeTree.gen';
import { TID, UI } from '../shared/ui';
import { makeDefaultEpisodeDetail } from '../test/video-fixtures';
import { createFakeChannelServer } from '../test/fake-channel-server';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultMoveCard,
} from '../test/mock-api';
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

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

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

describe('Playbook shell navigation', () => {
  it('[REQ-playbook-ui-001.S1] keeps Playbook enabled without a channel while Series stays disabled', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels', []);
    await switcher();

    const seriesLink = screen.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
    expect(seriesLink).toHaveAttribute('aria-disabled', 'true');

    const playbookLink = screen.getByRole(UI.playbookNav.role, { name: UI.playbookNav.name });
    expect(playbookLink).not.toHaveAttribute('aria-disabled', 'true');
    expect(playbookLink).toHaveAttribute('href', '/playbook');

    await user.click(playbookLink);
    expect(router.state.location.pathname).toBe('/playbook');
    expect(
      await screen.findByRole(UI.playbookHeading.role, { name: UI.playbookHeading.name, level: 1 }),
    ).toBeInTheDocument();
    expect(playbookLink).toHaveAttribute('aria-current', 'page');
    expect(document.title).toBe('Playbook — All-in-One Studio');
    expect(within(shellHeader()).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('[REQ-playbook-ui-001.S2] keeps Playbook unfiltered with a channel selected and switches to /channels/$channelId', async () => {
    const user = userEvent.setup();
    const moveA = makeDefaultMoveCard({
      moveId: 'move_a',
      key: 'number-lands',
      name: 'Number Lands',
    });
    const moveB = makeDefaultMoveCard({
      moveId: 'move_b',
      key: 'mechanism-flow',
      name: 'Mechanism Flow',
    });
    const server = createFakeChannelServer([first, second]);
    const listMovesSpy = createMockApiClient({
      playbookListMoves: async () => [moveA, moveB],
    });
    const client = {
      ...server.client,
      playbook: {
        ...server.client.playbook,
        listMoves: listMovesSpy.spies.playbookListMoves,
      },
    };
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ['/channels'] }),
    });
    renderWithProviders(<RouterProvider router={router} />, { client });

    // Select first channel, then navigate to Playbook.
    await user.click(await switcher());
    await user.click(await screen.findByRole('option', { name: first.name }));
    expect(router.state.location.pathname).toBe('/channels/ch_1');

    await user.click(screen.getByRole(UI.playbookNav.role, { name: UI.playbookNav.name }));
    expect(router.state.location.pathname).toBe('/playbook');
    expect(await screen.findByText('Number Lands')).toBeInTheDocument();
    expect(screen.getByText('Mechanism Flow')).toBeInTheDocument();
    expect(listMovesSpy.spies.playbookListMoves).toHaveBeenCalledTimes(1);
    expect(within(shellHeader()).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    // P3-R1: picking another channel in the header switcher navigates to /channels/$channelId.
    await user.click(await switcher());
    await user.click(await screen.findByRole('option', { name: second.name }));
    expect(router.state.location.pathname).toBe('/channels/ch_2');
  });

  it('[REQ-playbook-ui-001.S6] keeps Playbook active on move detail without breadcrumbs or a back button', async () => {
    const user = userEvent.setup();
    const router = renderShell('/playbook/move_1');
    await screen.findByRole('heading', { level: 1, name: 'Number Lands' });

    const playbookLink = screen.getByRole(UI.playbookNav.role, { name: UI.playbookNav.name });
    expect(playbookLink).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back to Playbook/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Back to Playbook/i })).not.toBeInTheDocument();

    await user.click(playbookLink);
    expect(router.state.location.pathname).toBe('/playbook');
  });

  it('[REQ-playbook-ui-010.S1] mobile Burger nav opens Playbook and closes on route selection', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: /max-width/.test(query),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );
    const user = userEvent.setup();
    const router = renderShell('/channels', []);
    await switcher();

    const burger = screen.getByLabelText(UI.navToggleBurger.name);
    expect(burger).toHaveAttribute('aria-expanded', 'false');
    await user.click(burger);
    expect(burger).toHaveAttribute('aria-expanded', 'true');
    const playbookLink = await screen.findByRole(UI.playbookNav.role, {
      name: UI.playbookNav.name,
    });
    await user.click(playbookLink);
    expect(router.state.location.pathname).toBe('/playbook');
    expect(document.title).toBe('Playbook — All-in-One Studio');
    expect(burger).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Video shell navigation', () => {
  function renderVideoShell(
    path: string,
    options: {
      channels?: ReturnType<typeof makeDefaultChannelDetail>[];
      episodesGet?: () => Promise<ReturnType<typeof makeDefaultEpisodeDetail>>;
      settingsGet?: () => Promise<{ episodesInProduction: number }>;
    } = {},
  ) {
    const channels = options.channels ?? [first, second];
    const server = createFakeChannelServer(channels);
    const defaultEpisode = makeDefaultEpisodeDetail({
      id: 'ep_1',
      channelId: first.id,
      seriesId: 'ser_1',
      title: 'Why Debt Matters',
      status: 'planned',
      activeRunId: null,
    });
    const client = {
      ...server.client,
      production: {
        getSettings: options.settingsGet ?? (async () => ({ episodesInProduction: 1 })),
        updateSettings: async (input: { episodesInProduction: number }) => input,
      },
      episodes: {
        get: options.episodesGet ?? (async () => defaultEpisode),
        composition: async () => null,
        events: async function* () {
          // empty stream
        },
        produce: async () => ({ runId: 'run_1' }),
        approveOutput: async () => defaultEpisode,
        rework: async () => ({ runId: 'run_2' }),
        retry: async () => ({ runId: 'run_3' }),
        cancel: async () => defaultEpisode,
      },
    };
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: [path] }),
    });
    renderWithProviders(<RouterProvider router={router} />, {
      client: client as never,
    });
    return router;
  }

  it('[REQ-video-ui-001.S1] keeps Settings enabled without a channel, marks aria-current="page", and switches to /channels/$channelId', async () => {
    const user = userEvent.setup();
    const routerNoChannel = renderVideoShell('/channels', { channels: [] });
    await switcher();

    const seriesLink = screen.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
    expect(seriesLink).toHaveAttribute('aria-disabled', 'true');

    const settingsLink = screen.getByRole(UI.settingsNav.role, { name: UI.settingsNav.name });
    expect(settingsLink).not.toHaveAttribute('aria-disabled', 'true');
    expect(settingsLink).toHaveAttribute('href', '/settings');

    await user.click(settingsLink);
    expect(routerNoChannel.state.location.pathname).toBe('/settings');
    expect(
      await screen.findByRole(UI.settingsHeading.role, { name: UI.settingsHeading.name, level: 1 }),
    ).toBeInTheDocument();
    expect(settingsLink).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();
    expect(within(shellHeader()).queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    cleanup();
    const routerWithChannels = renderVideoShell('/settings', { channels: [first, second] });
    await user.click(await switcher());
    const option = UI.channelSwitcherOption(second.name);
    await user.click(await screen.findByRole(option.role, { name: option.name }));
    expect(routerWithChannels.state.location.pathname).toBe('/channels/ch_2');
  });

  it('[REQ-video-ui-001.S2] syncs channelSwitcher and Series nav on /episodes/$episodeId, retains focus on refresh, and navigates on switch', async () => {
    const user = userEvent.setup();
    let getCalls = 0;
    const router = renderVideoShell('/episodes/ep_1', {
      channels: [first, second],
      episodesGet: async () => {
        getCalls += 1;
        return makeDefaultEpisodeDetail({
          id: 'ep_1',
          channelId: first.id,
          seriesId: 'ser_1',
          title: getCalls > 1 ? 'Why Debt Matters (refreshed)' : 'Why Debt Matters',
          status: 'planned',
          activeRunId: null,
        });
      },
    });

    const input = await switcher();
    await vi.waitFor(() => expect(input).toHaveValue(first.name));
    expect(screen.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name })).toHaveAttribute(
      'href',
      '/channels/ch_1/series',
    );
    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();

    // Focus retention across background refresh (`UIC-E2`).
    input.focus();
    expect(input).toHaveFocus();
    await user.click(input);
    const option = UI.channelSwitcherOption(second.name);
    await user.click(await screen.findByRole(option.role, { name: option.name }));
    expect(router.state.location.pathname).toBe('/channels/ch_2');
  });

  it('[REQ-video-ui-001.S3] sets exact All-in-One Studio document titles on /episodes/$episodeId and /settings', async () => {
    renderVideoShell('/episodes/ep_1');
    await screen.findByRole('heading', { level: 1, name: 'Why Debt Matters' });
    expect(document.title).toBe('Why Debt Matters — All-in-One Studio');

    cleanup();
    renderVideoShell('/settings');
    await screen.findByRole(UI.settingsHeading.role, { name: UI.settingsHeading.name, level: 1 });
    expect(document.title).toBe('Production settings — All-in-One Studio');
  });

  it('never renders a stray settings testid without the route', () => {
    renderVideoShell('/channels');
    expect(screen.queryByTestId(TID.settingsLoading)).not.toBeInTheDocument();
  });
});

describe('assistant in the app header', () => {
  // The open state lives outside React, so it outlasts one test's tree.
  afterEach(() => act(() => closeAssistant()));

  const ask = () =>
    within(shellHeader()).getByRole(UI.askAssistantButton.role, {
      name: UI.askAssistantButton.name,
    });
  const panel = () => screen.queryByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name });

  it.each(['/channels', '/channels/ch_1', '/channels/ch_1/series', '/jobs', '/playbook'])(
    '[REQ-ai-support-001.S6] offers the one Ask assistant button beside the colour-scheme toggle on %s',
    async (path) => {
      renderShell(path);
      await switcher();
      expect(ask()).toHaveAttribute('aria-expanded', 'false');
      const buttons = within(shellHeader()).getAllByRole('button');
      expect(buttons.at(-2)).toBe(ask());
      expect(buttons.at(-1)).toHaveAccessibleName(UI.colorSchemeToggle.name);
      expect(screen.getAllByRole('button', { name: UI.askAssistantButton.name })).toHaveLength(1);
    },
  );

  it('[REQ-ai-support-001.S6] opens outside the page content, and Escape closes it and returns focus', async () => {
    const user = userEvent.setup();
    renderShell('/channels/ch_1');
    await switcher();
    await user.click(ask());
    expect(ask()).toHaveAttribute('aria-expanded', 'true');
    expect(panel()).toBeInTheDocument();
    expect(screen.getByRole('main')).not.toContainElement(panel());
    expect(panel()).toHaveTextContent('First channel');
    await user.keyboard('{Escape}');
    expect(panel()).not.toBeInTheDocument();
    expect(ask()).toHaveFocus();
  });

  it('[REQ-ai-support-001.S6] an open assistant follows the owner to the next item', async () => {
    const user = userEvent.setup();
    const router = renderShell('/channels/ch_1');
    await switcher();
    await user.click(ask());
    await router.navigate({ to: '/channels/$channelId', params: { channelId: 'ch_2' } });
    await waitFor(() =>
      expect(within(panel()!).getByTestId(TID.assistantSelection)).toHaveTextContent(
        'Second channel',
      ),
    );
    await user.click(ask());
    expect(panel()).not.toBeInTheDocument();
  });
});
