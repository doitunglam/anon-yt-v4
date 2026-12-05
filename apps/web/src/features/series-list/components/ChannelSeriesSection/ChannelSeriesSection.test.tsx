import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { ToastProvider } from '../../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultSeriesDetail,
  makeDefaultSeriesSummary,
} from '../../../../test/mock-api';
import { ChannelSeriesSection } from './ChannelSeriesSection';

function renderSection(
  channelId: string,
  client: ReturnType<typeof createMockApiClient>['client'],
  onSelectSeries?: (seriesId: string) => void,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ToastProvider>
          <ChannelSeriesSection channelId={channelId} onSelectSeries={onSelectSeries} />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('ChannelSeriesSection', () => {
  it('[REQ-series-013.S1] lists channel series with status badges and creates a new series with action toast feedback', async () => {
    const user = userEvent.setup();
    const onSelectSeries = vi.fn();

    let items = [
      makeDefaultSeriesSummary({
        id: 'ser_existing',
        channelId: 'ch_1',
        title: 'Hidden Balance Sheets',
        planStatus: 'proposed',
        plannedEpisodeCount: 0,
      }),
    ];

    let resolveCreate: ((value: ReturnType<typeof makeDefaultSeriesDetail>) => void) | null = null;

    const { client, spies } = createMockApiClient({
      seriesList: async () => items,
      seriesCreate: async (input) =>
        new Promise((resolve) => {
          resolveCreate = (created) => {
            items = [
              ...items,
              makeDefaultSeriesSummary({
                id: created.id,
                channelId: created.channelId,
                title: created.title,
                topic: created.topic,
                episodeCount: created.episodeCount,
                planStatus: 'none',
                plannedEpisodeCount: 0,
              }),
            ];
            resolve(created);
          };
          void input;
        }),
    });

    renderSection('ch_1', client, onSelectSeries);

    expect(await screen.findByText('Hidden Balance Sheets')).toBeInTheDocument();
    expect(screen.getByText(/Proposed/i)).toBeInTheDocument();

    // Fill "New series" form
    await user.type(screen.getByLabelText(/Series title/i), 'SEC Deep Dives');
    await user.type(screen.getByLabelText(/Topic/i), 'Annual 10-K red flags');
    const countInput = screen.getByLabelText(/Episode count/i);
    await user.clear(countInput);
    await user.type(countInput, '5');

    await user.click(screen.getByRole('button', { name: /Create series/i }));

    // Pending toast appears immediately while create is in flight
    await waitFor(() => {
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    resolveCreate!(
      makeDefaultSeriesDetail({
        id: 'ser_new_1',
        channelId: 'ch_1',
        title: 'SEC Deep Dives',
        topic: 'Annual 10-K red flags',
        episodeCount: 5,
        planStatus: 'none',
      }),
    );

    expect(await screen.findByText('SEC Deep Dives')).toBeInTheDocument();
    expect(screen.getByText(/None/i)).toBeInTheDocument();
    expect(spies.seriesCreate).toHaveBeenCalledWith({
      channelId: 'ch_1',
      title: 'SEC Deep Dives',
      topic: 'Annual 10-K red flags',
      episodeCount: 5,
    });
  });

  it('[REQ-series-013.S2] a refused create adds nothing', async () => {
    const user = userEvent.setup();
    const items = [
      makeDefaultSeriesSummary({
        id: 'ser_existing',
        channelId: 'ch_1',
        title: 'Hidden Balance Sheets',
      }),
    ];
    const { client, spies } = createMockApiClient({
      seriesList: async () => items,
      seriesCreate: async () => {
        throw new Error('Episode count must be between 1 and 20');
      },
    });

    renderSection('ch_1', client);
    expect(await screen.findByText('Hidden Balance Sheets')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Series title/i), 'SEC Deep Dives');
    await user.click(screen.getByRole('button', { name: /Create series/i }));

    await waitFor(() => expect(spies.seriesCreate).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Episode count must be between 1 and 20/)).toBeInTheDocument();
    expect(screen.queryByText('SEC Deep Dives')).not.toBeInTheDocument();
    expect(screen.getAllByText('Hidden Balance Sheets')).toHaveLength(1);
  });
});
