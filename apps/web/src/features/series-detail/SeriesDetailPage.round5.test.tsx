import type { SeriesDetail } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../test/mock-api';
import { SeriesDetailPage } from './SeriesDetailPage';

// ROOT-FIX round 5 web scenario (specs/changes/series REQ-series-015 M13, N8): D8 — after ANY
// series action returns an error, the page re-reads the series and shows the server's current
// state (and reports if that re-read also fails).

function renderPage(client: ReturnType<typeof createMockApiClient>['client']) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ToastProvider>
          <SeriesDetailPage channelId="ch_1" seriesId="ser_1" />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

const PLAN: NonNullable<SeriesDetail['plan']> = {
  premise: 'Public companies hide debt in operating leases.',
  promise: 'Spot real leverage in any 10-K in 5 minutes.',
  episodes: [
    {
      order: 1,
      title: 'The Lease Illusion',
      question: 'How do operating leases distort debt ratios?',
      pitch: 'Walk through a retail 10-K footnote.',
      demand: 'High',
      surprise: 'Double debt',
      cost: 'Low',
    },
  ],
};

const PASSED: NonNullable<SeriesDetail['reviewRun']> = {
  passed: true,
  rounds: [
    {
      round: 1,
      allPassed: true,
      checks: [{ criterion: 'Premise is specific', passed: true, note: 'OK' }],
    },
  ],
};

describe('REQ-series-015 re-read series after any action error', () => {
  it('[REQ-series-015.S16] case A: startPlan rejects after server moved to failed -> page re-reads and shows failed plus Retry', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = makeDefaultSeriesDetail({ id: 'ser_1', planStatus: 'none' });
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesStartPlan: async () => {
        // Server committed beginPlanRun + failQueuedRun before answering the enqueue error.
        current = makeDefaultSeriesDetail({
          id: 'ser_1',
          planStatus: 'failed',
          activeRunId: 'run_1',
          failedTask: 'series.plan.draft',
          failedError: 'Could not queue the job: redis down',
        });
        throw new Error('redis down');
      },
    });

    renderPage(client);
    const generateBtn = await screen.findByRole('button', { name: /Generate Plan/i });
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(generateBtn);

    await waitFor(() => expect(spies.seriesStartPlan).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(spies.seriesGet.mock.calls.length, 're-reads series after error').toBeGreaterThan(
        readsBefore,
      ),
    );
    expect(await screen.findByText(/Could not queue the job: redis down/i)).toBeInTheDocument();
    expect(screen.getByText('series.plan.draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Retry/i })).toBeInTheDocument();
  });

  it('[REQ-series-015.S16] case B: reworkPlan rejects after server moved to failed -> page re-reads and shows failed plus Retry', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = makeDefaultSeriesDetail({
      id: 'ser_1',
      planStatus: 'approved',
      plan: PLAN,
      reviewRun: PASSED,
      activeRunId: 'run_1',
    });
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesReworkPlan: async () => {
        current = makeDefaultSeriesDetail({
          id: 'ser_1',
          planStatus: 'failed',
          plan: PLAN,
          reviewRun: null,
          activeRunId: 'run_2',
          failedTask: 'series.plan.draft',
          failedError: 'Could not queue the job: redis down',
        });
        throw new Error('redis down');
      },
    });

    renderPage(client);
    const notesInput = await screen.findByPlaceholderText(/Tell the planner what to adjust/i);
    await user.type(notesInput, 'Sharper angle');
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(screen.getByRole('button', { name: /Rework Plan/i }));

    await waitFor(() => expect(spies.seriesReworkPlan).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(spies.seriesGet.mock.calls.length, 're-reads series after error').toBeGreaterThan(
        readsBefore,
      ),
    );
    expect(await screen.findByText(/Could not queue the job: redis down/i)).toBeInTheDocument();
    expect(screen.getByText('series.plan.draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Retry/i })).toBeInTheDocument();
  });

  it('[REQ-series-015.S16] case C: retryPlanTask rejects after server moved to failed on a new run -> page re-reads and shows updated failed state plus Retry', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = makeDefaultSeriesDetail({
      id: 'ser_1',
      planStatus: 'failed',
      activeRunId: 'run_1',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
    });
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesRetryPlanTask: async () => {
        current = makeDefaultSeriesDetail({
          id: 'ser_1',
          planStatus: 'failed',
          activeRunId: 'run_2',
          failedTask: 'series.plan.review',
          failedError: 'Could not queue the job: redis down',
        });
        throw new Error('redis down');
      },
    });

    renderPage(client);
    expect(await screen.findByText('Model timeout')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /^Retry/i });
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(retryBtn);

    await waitFor(() => expect(spies.seriesRetryPlanTask).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(spies.seriesGet.mock.calls.length, 're-reads series after error').toBeGreaterThan(
        readsBefore,
      ),
    );
    expect(await screen.findByText(/Could not queue the job: redis down/i)).toBeInTheDocument();
    expect(screen.queryByText('Model timeout')).not.toBeInTheDocument();
    expect(screen.getByText('series.plan.review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Retry/i })).toBeInTheDocument();
  });

  it('[REQ-series-015.S16] case D: action error followed by failed re-read reports that refresh failed', async () => {
    const user = userEvent.setup();
    let failGet = false;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => {
        if (failGet) throw new Error('Network down');
        return makeDefaultSeriesDetail({ id: 'ser_1', planStatus: 'none' });
      },
      seriesStartPlan: async () => {
        failGet = true;
        throw new Error('redis down');
      },
    });

    renderPage(client);
    const generateBtn = await screen.findByRole('button', { name: /Generate Plan/i });
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(generateBtn);

    await waitFor(() => expect(spies.seriesStartPlan).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(spies.seriesGet.mock.calls.length, 'attempted re-read after error').toBeGreaterThan(
        readsBefore,
      ),
    );
    expect(await screen.findByText(/refresh failed.*Network down/i)).toBeInTheDocument();
  });
});
