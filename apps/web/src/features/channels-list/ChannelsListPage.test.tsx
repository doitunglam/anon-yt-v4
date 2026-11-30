import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelsListPage } from './ChannelsListPage';

function renderChannelsList(
  client: ReturnType<typeof createMockApiClient>['client'],
  props: {
    onSelectChannel?: (channelId: string) => void;
    onChannelCreated?: (channelId: string) => void;
  } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ToastProvider>
          <ChannelsListPage {...props} />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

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
    expect(screen.getByText(/Ready/i)).toBeInTheDocument();
    expect(screen.getByText('No outputs')).toBeInTheDocument();
    expect(screen.getByText(/5 owner gates/i)).toBeInTheDocument();
    expect(screen.getByText(/Full vibe/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Idle/i).length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByText('Anon Analyst'));
    expect(onSelectChannel).toHaveBeenCalledWith('ch_1');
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

    await user.type(screen.getByLabelText(/Name/i), 'Macro Watch');
    await user.selectOptions(screen.getByLabelText(/Niche/i), 'finance');
    await user.type(screen.getByLabelText(/Description/i), 'Macro data explainers.');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));

    await waitFor(() => {
      expect(spies.channelsCreate).toHaveBeenCalledTimes(1);
    });
    expect(spies.channelsCreate.mock.calls[0]?.[0]).toMatchObject({
      name: 'Macro Watch',
      niche: 'finance',
      description: 'Macro data explainers.',
    });
    expect(onChannelCreated).toHaveBeenCalledWith('ch_macro');
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  it('[REQ-channel-013.S3] double-submitting the New channel form creates one channel', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);

    await user.type(screen.getByLabelText(/Name/i), 'Macro Watch');
    const hold = server.hold('create');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await hold.arrived;
    await user.click(screen.getByRole('button', { name: /Creating…|Create channel/i }));
    await user.type(screen.getByLabelText(/Name/i), '{Enter}');

    expect(server.spies.channelsCreate).toHaveBeenCalledTimes(1);
    const button = screen.getByRole('button', { name: /Creating…/i });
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

    server.failNext('create', 'Network down');
    await user.type(screen.getByLabelText(/Name/i), 'Macro Watch');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Network down'));

    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(2));
    expect(typeof requestIdOf(0)).toBe('string');
    expect(String(requestIdOf(0)).length).toBeGreaterThan(0);
    expect(requestIdOf(1)).toBe(requestIdOf(0));

    await waitFor(() => expect(screen.getByText('Macro Watch')).toBeInTheDocument());
    await user.type(screen.getByLabelText(/Name/i), 'Rates Desk');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(3));
    expect(requestIdOf(2)).not.toBe(requestIdOf(0));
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

    server.failNext('create', 'Network down');
    await user.type(screen.getByLabelText(/Name/i), 'Macro Wtach');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Network down'));

    const name = screen.getByLabelText(/Name/i);
    await user.clear(name);
    await user.type(name, 'Macro Watch');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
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

    server.loseNextResponse('create', 'Network down');
    await user.type(screen.getByLabelText(/Name/i), 'Macro Wtach');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Network down'));
    // M5: the list is re-read after the failure, so the created channel is shown.
    await waitFor(() => expect(screen.getByText('Macro Wtach')).toBeInTheDocument());

    const name = screen.getByLabelText(/Name/i) as HTMLInputElement;
    await user.clear(name);
    await user.type(name, 'Macro Watch');
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(server.spies.channelsCreate).toHaveBeenCalledTimes(2));
    expect(requestIdOf(server, 1)).not.toBe(requestIdOf(server, 0));

    await waitFor(() => expect(screen.getByText('Macro Watch')).toBeInTheDocument());
    expect(screen.getByText('Macro Wtach')).toBeInTheDocument();
    expect(
      screen.queryByText(/Create failed: Request .* already created a different channel/),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-021.S11] an unchanged retry with an empty Language keeps its requestId', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([]);
    renderChannelsList(server.client);
    await waitFor(() => expect(server.spies.channelsList).toHaveBeenCalled());

    server.loseNextResponse('create', 'Network down');
    await user.type(screen.getByLabelText(/Name/i), 'Macro Watch');
    await user.clear(screen.getByLabelText(/Language/i));
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Network down'));

    // Nothing changed: Create again is a retry of the same submission (M4, M6, N7).
    await user.click(screen.getByRole('button', { name: /Create channel/i }));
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
