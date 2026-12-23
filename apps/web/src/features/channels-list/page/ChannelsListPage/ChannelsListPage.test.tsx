import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '../../../../routeTree.gen';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelsListPage } from './ChannelsListPage';

function renderChannelsList(
  client: ReturnType<typeof createMockApiClient>['client'],
  props: {
    onSelectChannel?: (channelId: string) => void;
    onChannelCreated?: (channelId: string) => void;
  } = {},
) {
  return renderWithProviders(<ChannelsListPage {...props} />, { client });
}

/** Opens the `New channel` `Modal` from the header/empty-state CTA and returns the dialog node. */
async function openNewChannelModal(user: ReturnType<typeof userEvent.setup>) {
  const triggers = await screen.findAllByRole(UI.newChannelButton.role, {
    name: UI.newChannelButton.name,
  });
  await user.click(triggers[0]!);
  return screen.findByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name });
}

/** Registry locators inside `New channel` `Modal` (`specs/changes/channel/ui-ids.md`). */
const nameInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name });
const nicheCard = (modal: HTMLElement, label: 'Finance' | 'Custom') => {
  const id = UI.nicheOptionButton(label);
  return within(modal).getByRole(id.role, { name: id.name });
};
const languageInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelLanguageInput.role, { name: UI.channelLanguageInput.name });
const descriptionInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelDescriptionInput.role, {
    name: UI.channelDescriptionInput.name,
  });
const createButton = (modal: HTMLElement) =>
  within(modal).getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name });
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

describe('ChannelsListPage', () => {
  it('[REQ-channel-013.S1] renders channels overview with niche badges, output counts, plan readiness, review summary, and activity state', async () => {
    const user = userEvent.setup();
    const onSelectChannel = vi.fn();

    const { client } = createMockApiClient({
      channelsList: async () => [
        {
          id: 'ch_1',
          name: 'Anon Analyst',
          niche: 'finance',
          description: 'Plain-English breakdowns of public filings.',
          language: 'English',
          outputCount: 14,
          planValid: true,
          planRefusal: null,
          ownerGateCount: 5,
          fullVibe: false,
          fieldCount: 2,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
        {
          id: 'ch_2',
          name: 'Lab',
          niche: 'custom',
          description: '',
          language: 'English',
          outputCount: 0,
          planValid: false,
          planRefusal: 'No outputs',
          ownerGateCount: 0,
          fullVibe: true,
          fieldCount: 0,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
      ],
    });

    renderChannelsList(client, { onSelectChannel });

    expect(await screen.findByText('Anon Analyst')).toBeInTheDocument();
    expect(screen.getByText('Lab')).toBeInTheDocument();
    const cards = screen.getAllByTestId(TID.channelCard);
    const anonCard = cards.find((card) => within(card).queryByText('Anon Analyst'));
    const labCard = cards.find((card) => within(card).queryByText('Lab'));
    expect(anonCard).toBeDefined();
    expect(labCard).toBeDefined();

    expect(within(anonCard!).getByText('AA')).toBeInTheDocument();
    expect(within(anonCard!).getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
    const anonMeta = within(anonCard!).getByTestId(TID.channelCardMeta);
    expect(
      within(anonMeta)
        .getAllByTestId(TID.categoryText)
        .some((el) => /Finance/i.test(el.textContent ?? '')),
    ).toBe(true);
    expect(anonMeta).not.toHaveTextContent('14 outputs');
    expect(anonMeta).not.toHaveTextContent('5 review pauses');
    expect(anonMeta).not.toHaveTextContent('2 fields');

    const labBadge = within(labCard!).getByTestId(TID.entityStatusBadge);
    expect(labBadge).toHaveTextContent('Setup');
    expect(within(labCard!).queryByText('Ready')).not.toBeInTheDocument();
    const labMeta = within(labCard!).getByTestId(TID.channelCardMeta);
    expect(
      within(labMeta)
        .getAllByTestId(TID.categoryText)
        .some((el) => /Custom/i.test(el.textContent ?? '')),
    ).toBe(true);
    expect(labMeta).not.toHaveTextContent('No review pauses');
    expect(labMeta).not.toHaveTextContent('0 fields');

    expect(screen.queryByText(/owner gates/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Full vibe/i)).not.toBeInTheDocument();

    await user.click(
      within(labCard!).getByRole(UI.statusRefusalInfoButton.role, {
        name: UI.statusRefusalInfoButton.name,
      }),
    );
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');

    const anonAnalyst = UI.channelCardSelectButton('Anon Analyst');
    await user.click(screen.getByRole(anonAnalyst.role, { name: anonAnalyst.name }));
    expect(onSelectChannel).toHaveBeenCalledWith('ch_1');
  });

  it('[REQ-channel-028.S1] derives EntityStatusBadge in priority order Needs you > Producing > Ready > Setup on /channels cards', async () => {
    const { client } = createMockApiClient({
      channelsList: async () => [
        {
          id: 'ch_needs',
          name: 'Needs You Channel',
          niche: 'finance',
          description: '',
          language: 'English',
          outputCount: 14,
          planValid: true,
          planRefusal: null,
          ownerGateCount: 5,
          fullVibe: false,
          fieldCount: 8,
          activity: { producing: true, waitingCount: 2, activeItemsCount: 3 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
        {
          id: 'ch_prod',
          name: 'Producing Channel',
          niche: 'finance',
          description: '',
          language: 'English',
          outputCount: 14,
          planValid: true,
          planRefusal: null,
          ownerGateCount: 5,
          fullVibe: false,
          fieldCount: 8,
          activity: { producing: true, waitingCount: 0, activeItemsCount: 1 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
        {
          id: 'ch_ready',
          name: 'Ready Channel',
          niche: 'finance',
          description: '',
          language: 'English',
          outputCount: 14,
          planValid: true,
          planRefusal: null,
          ownerGateCount: 5,
          fullVibe: false,
          fieldCount: 8,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
        {
          id: 'ch_setup',
          name: 'Setup Channel',
          niche: 'custom',
          description: '',
          language: 'English',
          outputCount: 0,
          planValid: false,
          planRefusal: 'No outputs',
          ownerGateCount: 0,
          fullVibe: true,
          fieldCount: 4,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
      ],
    });

    renderChannelsList(client);
    await screen.findByText('Needs You Channel');

    const cards = screen.getAllByTestId(TID.channelCard);
    const byName = (name: string) => {
      const card = cards.find((c) => within(c).queryByText(name));
      expect(card).toBeDefined();
      return within(card!).getAllByTestId(TID.entityStatusBadge);
    };

    const needsBadges = byName('Needs You Channel');
    expect(needsBadges).toHaveLength(1);
    expect(needsBadges[0]).toHaveTextContent('Needs you');
    expect(needsBadges[0]).toHaveAttribute('data-status', 'needs-you');

    const prodBadges = byName('Producing Channel');
    expect(prodBadges).toHaveLength(1);
    expect(prodBadges[0]).toHaveTextContent('Producing');
    expect(prodBadges[0]).toHaveAttribute('data-status', 'producing');

    const readyBadges = byName('Ready Channel');
    expect(readyBadges).toHaveLength(1);
    expect(readyBadges[0]).toHaveTextContent('Ready');
    expect(readyBadges[0]).toHaveAttribute('data-status', 'ready');

    const setupBadges = byName('Setup Channel');
    expect(setupBadges).toHaveLength(1);
    expect(setupBadges[0]).toHaveTextContent('Setup');
    expect(setupBadges[0]).toHaveAttribute('data-status', 'setup');
  });

  it('[REQ-channel-028.S2] Setup EntityStatusBadge opens plan refusal only via info trigger and closes on Escape', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      channelsList: async () => [
        {
          id: 'ch_setup',
          name: 'Lab',
          niche: 'custom',
          description: '',
          language: 'English',
          outputCount: 0,
          planValid: false,
          planRefusal: 'No outputs',
          ownerGateCount: 0,
          fullVibe: true,
          fieldCount: 4,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
      ],
    });

    renderChannelsList(client);
    const badge = await screen.findByTestId(TID.entityStatusBadge);
    expect(badge).toHaveTextContent('Setup');

    badge.focus();
    expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument();
    const info = screen.getByRole(UI.statusRefusalInfoButton.role, {
      name: UI.statusRefusalInfoButton.name,
    });
    await user.click(info);
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument(),
    );
  });

  it('[REQ-channel-013.S2] creates a new channel from the overview form and displays toast confirmation', async () => {
    const user = userEvent.setup();
    const onChannelCreated = vi.fn();

    const { client, spies } = createMockApiClient({
      channelsList: async () => [],
      channelsCreate: async (input) =>
        makeDefaultChannelDetail({
          id: 'ch_macro',
          name: input.name,
          niche: input.niche,
          description: input.description ?? '',
        }),
    });

    renderChannelsList(client, { onChannelCreated });

    const modal = await openNewChannelModal(user);
    await user.type(nameInput(modal), 'Macro Watch');
    await user.click(nicheCard(modal, 'Finance'));
    await user.type(descriptionInput(modal), 'Macro data explainers.');
    await user.click(createButton(modal));

    await waitFor(() => {
      expect(spies.channelsCreate).toHaveBeenCalledTimes(1);
    });
    expect(spies.channelsCreate.mock.calls[0]?.[0]).toMatchObject({
      name: 'Macro Watch',
      niche: 'finance',
      description: 'Macro data explainers.',
    });
    expect(onChannelCreated).toHaveBeenCalledWith('ch_macro');
    const toast = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
    expect(toast).toHaveTextContent('Channel created');
    expect(toast).not.toHaveTextContent('Add outputs to finish setup.');
  });

  it('[REQ-channel-013.S3] double-submitting the New channel form creates one channel', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);

    const modal = await openNewChannelModal(user);
    await user.type(nameInput(modal), 'Macro Watch');
    const hold = server.hold('create');
    await user.click(createButton(modal));
    await hold.arrived;
    await user.click(within(modal).getByRole('button', { name: /Creating…|Create channel/i }));
    await user.type(nameInput(modal), '{Enter}');

    expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
    const button = within(modal).getByRole('button', { name: /Creating…/i });
    expect(button).toBeDisabled();

    hold.release();
    await waitFor(() => expect(screen.getAllByText('Macro Watch')).toHaveLength(1));
    expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
  });

  it('[REQ-channel-021.S5] the New channel form reuses its requestId only for retries', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);
    const requestIdOf = (n: number) =>
      (server.spies.channelsCreate.mock.calls[n]?.[0] as { requestId?: unknown } | undefined)
        ?.requestId;

    const modal = await openNewChannelModal(user);
    server.failNext('create', 'Network down');
    await user.type(nameInput(modal), 'Macro Watch');
    await user.click(createButton(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Network down'));

    await user.click(createButton(modal));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(2));
    expect(typeof requestIdOf(0)).toBe('string');
    expect(String(requestIdOf(0)).length).toBeGreaterThan(0);
    expect(requestIdOf(1)).toBe(requestIdOf(0));

    await waitFor(() => expect(screen.getByText('Macro Watch')).toBeInTheDocument());
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name }),
      ).not.toBeInTheDocument(),
    );

    const secondModal = await openNewChannelModal(user);
    await user.type(nameInput(secondModal), 'Rates Desk');
    await user.click(createButton(secondModal));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(3));
    expect(requestIdOf(2)).not.toBe(requestIdOf(0));
  });

  it('[REQ-channel-037.S1] renders Studio desk header CTA, cards with avatar without unrequested counts, dashed grid-end card, and no inline form', async () => {
    const { client } = createMockApiClient({
      channelsList: async () => [
        {
          id: 'ch_1',
          name: 'Anon Analyst',
          niche: 'finance',
          description: 'Plain-English breakdowns.',
          language: 'English',
          outputCount: 14,
          planValid: true,
          planRefusal: null,
          ownerGateCount: 5,
          fullVibe: false,
          fieldCount: 8,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
        {
          id: 'ch_2',
          name: 'Lab',
          niche: 'custom',
          description: '',
          language: 'English',
          outputCount: 0,
          planValid: false,
          planRefusal: 'No outputs',
          ownerGateCount: 0,
          fullVibe: true,
          fieldCount: 4,
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
          createdAt: '2026-11-29T09:00:00Z',
          updatedAt: '2026-11-29T09:05:00Z',
        },
      ],
    });

    renderChannelsList(client);

    const cards = await screen.findAllByTestId(TID.channelCard);
    expect(cards).toHaveLength(2);
    expect(
      screen.getByRole(UI.channelsPageHeading.role, {
        level: 1,
        name: UI.channelsPageHeading.name,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: UI.channelsPageHeading.name }),
    ).not.toBeInTheDocument();
    // No always-open inline create form on the overview page.
    expect(
      screen.queryByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
    ).not.toBeInTheDocument();

    // Header primary button + dashed grid-end New channel card.
    const newTriggers = screen.getAllByRole(UI.newChannelButton.role, {
      name: UI.newChannelButton.name,
    });
    expect(newTriggers).toHaveLength(2);
    expect(within(cards[0]!).getByText('AA')).toBeInTheDocument();
    expect(within(cards[0]!).getByTestId(TID.channelCardMeta)).not.toHaveTextContent(
      '5 review pauses',
    );
    expect(within(cards[0]!).getByTestId(TID.channelCardMeta)).not.toHaveTextContent('8 fields');
    expect(within(cards[1]!).getByTestId(TID.channelCardMeta)).not.toHaveTextContent(
      'No review pauses',
    );
    expect(within(cards[1]!).getByTestId(TID.channelCardMeta)).not.toHaveTextContent('4 fields');
    expect(screen.queryByText(/owner gates|full vibe/i)).not.toBeInTheDocument();
  });

  it('[REQ-channel-037.S2] opens New channel Modal with Finance/Custom niche picker cards and settles to consequence toast', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);

    await screen.findByTestId(TID.channelsEmptyState);
    const modal = await openNewChannelModal(user);

    const financeBtn = nicheCard(modal, 'Finance');
    const customBtn = nicheCard(modal, 'Custom');
    expect(financeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(customBtn).toHaveAttribute('aria-pressed', 'false');
    expect(languageInput(modal)).toHaveValue('English');
    expect(createButton(modal)).toBeDisabled();
    expect(
      within(modal).getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    ).toBeInTheDocument();

    await user.click(customBtn);
    expect(customBtn).toHaveAttribute('aria-pressed', 'true');
    expect(financeBtn).toHaveAttribute('aria-pressed', 'false');

    await user.type(nameInput(modal), 'Macro Watch');
    await user.type(descriptionInput(modal), 'Macro explainers.');
    expect(createButton(modal)).toBeEnabled();
    await user.click(createButton(modal));

    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1));
    const call = server.spies.channelsCreate.mock.calls[0]?.[0] as {
      name: string;
      niche: string;
      description?: string;
      requestId?: string;
    };
    expect(call).toMatchObject({
      name: 'Macro Watch',
      niche: 'custom',
      description: 'Macro explainers.',
    });
    expect(typeof call.requestId).toBe('string');
    expect(call.requestId!.length).toBeGreaterThan(0);

    await waitFor(() =>
      expect(
        screen.queryByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name }),
      ).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Macro Watch')).toBeInTheDocument();
    expect(toastRegion()).toHaveTextContent('Channel created');
  });
});

describe('REQ-channel-021 New channel form after a failed create', () => {
  const requestIdOf = (server: ReturnType<typeof createFakeChannelServer>, n: number) =>
    (server.spies.channelsCreate.mock.calls[n]?.[0] as { requestId?: unknown } | undefined)
      ?.requestId;

  it('[REQ-channel-021.S9] editing the form after a failed create starts a new request', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);

    const modal = await openNewChannelModal(user);
    server.failNext('create', 'Network down');
    await user.type(nameInput(modal), 'Macro Wtach');
    await user.click(createButton(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Network down'));

    const name = nameInput(modal);
    await user.clear(name);
    await user.type(name, 'Macro Watch');
    await user.click(createButton(modal));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(2));
    expect(typeof requestIdOf(server, 1)).toBe('string');
    expect(requestIdOf(server, 1)).not.toBe(requestIdOf(server, 0));

    await waitFor(() => expect(screen.getAllByText('Macro Watch')).toHaveLength(1));
    expect(screen.queryByText(/already created a different channel/)).not.toBeInTheDocument();
  });

  it('[REQ-channel-021.S10] a create whose response was lost is shown, not stuck on CONFLICT', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);
    await waitFor(() => expect(server.spies.channelsList).toHaveBeenCalled());

    const modal = await openNewChannelModal(user);
    server.loseNextResponse('create', 'Network down');
    await user.type(nameInput(modal), 'Macro Wtach');
    await user.click(createButton(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Network down'));
    // M5: the list is re-read after the failure, so the created channel is shown.
    await waitFor(() => expect(screen.getByText('Macro Wtach')).toBeInTheDocument());

    const name = nameInput(modal) as HTMLInputElement;
    await user.clear(name);
    await user.type(name, 'Macro Watch');
    await user.click(createButton(modal));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(2));
    expect(requestIdOf(server, 1)).not.toBe(requestIdOf(server, 0));

    await waitFor(() => expect(screen.getByText('Macro Watch')).toBeInTheDocument());
    expect(screen.getByText('Macro Wtach')).toBeInTheDocument();
    expect(
      screen.queryByText(
        /Could not create channel: Request .* already created a different channel/,
      ),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-021.S11] an unchanged retry with an empty Language keeps its requestId', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);
    await waitFor(() => expect(server.spies.channelsList).toHaveBeenCalled());

    const modal = await openNewChannelModal(user);
    server.loseNextResponse('create', 'Network down');
    await user.type(nameInput(modal), 'Macro Watch');
    await user.clear(languageInput(modal));
    await user.click(createButton(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Network down'));

    // Nothing changed: Create again is a retry of the same submission (M4, M6, N7).
    await user.click(createButton(modal));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(2));
    expect(typeof requestIdOf(server, 0)).toBe('string');
    expect(requestIdOf(server, 1)).toBe(requestIdOf(server, 0));

    // N1: one channel on the server, in English, listed once.
    const onServer = (await server.client.channels.list()).filter((c) => c.name === 'Macro Watch');
    expect(onServer).toHaveLength(1);
    expect(onServer[0]?.language).toBe('English');
    await waitFor(() => expect(screen.getAllByText('Macro Watch')).toHaveLength(1));
  });
});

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

describe('ChannelsListPage New channel defaults', () => {
  it.each([
    ['the stored language', async () => ({ language: 'French', episodesPerSeries: 8 }), 'French'],
    [
      'English when the settings cannot be loaded',
      async () => {
        throw new Error('offline');
      },
      'English',
    ],
  ])('opens the New channel window with %s', async (_name, newItemDefaultsGet, language) => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({ channelsList: async () => [], newItemDefaultsGet });
    renderWithProviders(<ChannelsListPage />, { client });

    await user.click((await screen.findAllByRole('button', { name: /New channel/ }))[0]!);

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue(language),
    );
  });
});
