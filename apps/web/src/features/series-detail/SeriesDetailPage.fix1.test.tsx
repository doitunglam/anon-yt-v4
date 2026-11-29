import type { SeriesDetail } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../test/mock-api';
import { SeriesDetailPage } from './SeriesDetailPage';

function renderSeriesDetail(
  channelId: string,
  seriesId: string,
  client: ReturnType<typeof createMockApiClient>['client'],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ToastProvider>
          <SeriesDetailPage channelId={channelId} seriesId={seriesId} />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

const PROPOSED_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  planStatus: 'proposed',
  activeRunId: 'run_1',
  plan: {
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
      {
        order: 2,
        title: 'Pension Time Bombs',
        question: 'When do pension deficits eat cash flow?',
        pitch: 'Compare discount rate assumptions.',
        demand: 'Medium',
        surprise: 'Hidden deficits',
        cost: 'Low',
      },
    ],
  },
  reviewRun: {
    passed: true,
    rounds: [
      {
        round: 1,
        allPassed: true,
        checks: [{ criterion: 'Premise is specific', passed: true, note: 'OK' }],
      },
    ],
  },
});

describe('SeriesDetailPage fix1 regressions (B1, N1)', () => {
  it('B1: approves asynchronously via drafting + SSE completion without instant approved mock', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    let current: SeriesDetail = PROPOSED_SERIES;

    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesApprovePlan: async () => {
        // Real API moves status to 'drafting' and enqueues resume; episodes are NOT materialized yet
        current = {
          ...PROPOSED_SERIES,
          planStatus: 'drafting',
          episodes: [],
        };
        return { ok: true, runId: 'run_1' };
      },
      seriesPlanEvents: async () => stream.iterable,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    const approveBtn = await screen.findByRole('button', { name: /Approve Plan/i });
    await user.click(approveBtn);

    await waitFor(() => {
      expect(spies.seriesApprovePlan).toHaveBeenCalledWith({ seriesId: 'ser_1' });
    });

    // While worker is materializing, Approve button is gone and live progress is shown
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Approve Plan/i })).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/Planning in progress/i)).toBeInTheDocument();

    // Worker resumes, runs materialize, and completes over SSE
    stream.push({
      type: 'resumed',
      runId: 'run_1',
      seq: 5,
      traceId: 't1',
      ts: '2026-11-29T10:00:05Z',
      approved: true,
    });
    stream.push({
      type: 'step',
      runId: 'run_1',
      seq: 6,
      traceId: 't1',
      ts: '2026-11-29T10:00:06Z',
      node: 'series.plan.materialize',
    });
    expect(await screen.findByText(/series\.plan\.materialize/i)).toBeInTheDocument();

    current = {
      ...PROPOSED_SERIES,
      planStatus: 'approved',
      episodes: PROPOSED_SERIES.plan!.episodes.map((ep) => ({
        id: `ep_${ep.order}`,
        seriesId: 'ser_1',
        channelId: 'ch_1',
        ...ep,
        status: 'planned' as const,
        createdAt: '2026-11-29T10:00:07Z',
        updatedAt: '2026-11-29T10:00:07Z',
      })),
    };
    stream.push({
      type: 'completed',
      runId: 'run_1',
      seq: 7,
      traceId: 't1',
      ts: '2026-11-29T10:00:07Z',
      output: 'Series plan approved with 2 planned episodes',
    });
    stream.finish();

    // Page automatically transitions to approved and renders materialized episodes
    expect(await screen.findByText('The Lease Illusion')).toBeInTheDocument();
    expect(screen.getByText('Pension Time Bombs')).toBeInTheDocument();
    expect(screen.getAllByText(/^Planned$/i)).toHaveLength(2);
  });

  it('N1: hides Retry button for checklist-exhausted failure and guides owner to Rework Plan', async () => {
    const exhaustedSeries = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'failed',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 3,
            allPassed: false,
            checks: [
              {
                criterion: 'Premise is specific',
                passed: false,
                note: 'Still too vague',
              },
            ],
          },
        ],
      },
    });

    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => exhaustedSeries,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    expect(await screen.findByText(/Checklist did not pass after 3 rounds/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Retry$/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rework Plan/i })).toBeInTheDocument();
  });

  it('R1: shows Retry button on a task failure even if reviewRun has a prior failed round', async () => {
    const user = userEvent.setup();
    const taskFailedSeries = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'failed',
      activeRunId: 'run_2',
      failedTask: 'series.plan.draft',
      failedError: 'Transient model timeout',
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 3,
            allPassed: false,
            checks: [{ criterion: 'Premise is specific', passed: false, note: 'Stale' }],
          },
        ],
      },
    });

    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => taskFailedSeries,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    expect(await screen.findByText(/series\.plan\.draft/i)).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /^Retry$/i });
    await user.click(retryBtn);

    await waitFor(() => {
      expect(spies.seriesRetryPlanTask).toHaveBeenCalledWith({ seriesId: 'ser_1' });
    });
  });
});
