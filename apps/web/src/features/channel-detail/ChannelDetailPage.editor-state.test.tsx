import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelDetailPage } from './ChannelDetailPage';

describe('ChannelDetailPage editor state persistence', () => {
  it('[REQ-channel-019.S1] preserves unsaved description edits across refetches and unrelated mutations', async () => {
    const user = userEvent.setup();
    const initial = makeDefaultChannelDetail({
      id: 'ch_1',
      description: 'Original server description.',
    });
    let current = initial;

    const { client } = createMockApiClient({
      channelsGet: async () => ({ ...current }),
      channelsSetStepReview: async () => {
        current = {
          ...current,
          reviewMap: {
            ...current.reviewMap,
            steps: current.reviewMap.steps.map((s) =>
              s.step === 'script' ? { ...s, mode: 'auto', ownerApprovedCount: 0 } : s,
            ),
          },
        };
        return current;
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <ToastProvider>
            <ChannelDetailPage channelId="ch_1" />
          </ToastProvider>
        </ApiProvider>
      </QueryClientProvider>,
    );

    const descInput = (await screen.findByLabelText(/Channel description/i)) as HTMLTextAreaElement;
    expect(descInput.value).toBe('Original server description.');

    await user.clear(descInput);
    await user.type(descInput, 'Unsaved draft edit.');
    expect(descInput.value).toBe('Unsaved draft edit.');

    // Trigger an unrelated mutation + refetch on the same channel
    await user.click(screen.getByRole('button', { name: /Toggle script review/i }));
    await queryClient.refetchQueries({ queryKey: ['channels', 'ch_1'] });

    await waitFor(() => {
      expect(descInput.value).toBe('Unsaved draft edit.');
    });
  });

  it('[REQ-channel-019.S2] reinitializes form state when channelId changes and syncs after a successful save', async () => {
    const user = userEvent.setup();
    const ch1 = makeDefaultChannelDetail({
      id: 'ch_1',
      name: 'Channel One',
      description: 'First channel.',
    });
    const ch2 = makeDefaultChannelDetail({
      id: 'ch_2',
      name: 'Channel Two',
      description: 'Second channel.',
    });

    const { client } = createMockApiClient({
      channelsGet: async ({ channelId }) => (channelId === 'ch_1' ? ch1 : ch2),
      channelsUpdate: async (input) => ({
        ...(input.channelId === 'ch_1' ? ch1 : ch2),
        description: (input.description ?? '').trim(),
      }),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <ToastProvider>
            <ChannelDetailPage channelId="ch_1" />
          </ToastProvider>
        </ApiProvider>
      </QueryClientProvider>,
    );

    const descInput = (await screen.findByLabelText(/Channel description/i)) as HTMLTextAreaElement;
    await user.clear(descInput);
    await user.type(descInput, '  Trimmed after save.  ');
    await user.click(screen.getByRole('button', { name: /Save description/i }));

    await waitFor(() => {
      expect(descInput.value).toBe('Trimmed after save.');
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <ToastProvider>
            <ChannelDetailPage channelId="ch_2" />
          </ToastProvider>
        </ApiProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect((screen.getByLabelText(/Channel description/i) as HTMLTextAreaElement).value).toBe(
        'Second channel.',
      );
    });
  });
});
