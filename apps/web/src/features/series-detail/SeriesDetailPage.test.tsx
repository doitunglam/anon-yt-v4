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
      {
        order: 3,
        title: 'Supply Chain Factoring',
        question: 'Is reverse factoring just hidden debt?',
        pitch: 'Trace accounts payable spikes.',
        demand: 'High',
        surprise: 'Liquidity cliff',
        cost: 'Medium',
      },
    ],
  },
  reviewRun: {
    passed: true,
    rounds: [
      {
        round: 1,
        allPassed: true,
        checks: [
          {
            criterion: 'Premise and viewer promise are specific',
            passed: true,
            note: 'Specific and clear',
          },
          {
            criterion: 'Episode slate matches requested count',
            passed: true,
            note: '3 of 3 episodes',
          },
        ],
      },
    ],
  },
  fieldDefinitions: [
    {
      key: 'target_audience',
      label: 'Target Audience',
      level: 'series',
      kind: 'text',
      filledBy: 'owner',
      instruction: '',
      givenTo: ['ot_series_plan'],
      removed: false,
    },
  ],
  fieldValues: { target_audience: 'Retail investors' },
});

describe('SeriesDetailPage', () => {
  it('[REQ-series-014.S1] renders proposed plan, scoped checklist, custom fields, and approves into planned episodes', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED_SERIES;

    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesApprovePlan: async () => {
        current = {
          ...PROPOSED_SERIES,
          planStatus: 'approved',
          episodes: PROPOSED_SERIES.plan!.episodes.map((ep) => ({
            id: `ep_${ep.order}`,
            seriesId: 'ser_1',
            channelId: 'ch_1',
            ...ep,
            status: 'planned' as const,
            createdAt: '2026-11-29T10:00:00Z',
            updatedAt: '2026-11-29T10:00:00Z',
          })),
        };
        return { ok: true, runId: 'run_1' };
      },
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    expect(
      await screen.findByText('Public companies hide debt in operating leases.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Spot real leverage in any 10-K in 5 minutes.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Premise and viewer promise are specific')).toBeInTheDocument();
    expect(screen.getByText('Episode slate matches requested count')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Plan/i })).toBeInTheDocument();
    expect(screen.getByText('Target Audience')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Approve Plan/i }));

    await waitFor(() => {
      expect(spies.seriesApprovePlan).toHaveBeenCalledWith({ seriesId: 'ser_1' });
    });

    expect(await screen.findByText('The Lease Illusion')).toBeInTheDocument();
    expect(screen.getAllByText(/^Planned$/i).length).toBeGreaterThanOrEqual(3);
  });

  it('[REQ-series-014.S2] hides Approve Plan when reviewRun.passed is false and shows unticked checklist item', async () => {
    const failedChecklistSeries = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'failed',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass',
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 3,
            allPassed: false,
            checks: [
              {
                criterion: 'Every episode has a distinct question',
                passed: false,
                note: 'Episodes 2 and 3 overlap',
              },
            ],
          },
        ],
      },
    });

    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => failedChecklistSeries,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    expect(
      await screen.findByText('Every episode has a distinct question'),
    ).toBeInTheDocument();
    expect(screen.getByText('Episodes 2 and 3 overlap')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Plan/i })).not.toBeInTheDocument();
  });

  it('[REQ-series-015.S1] streams live SSE steps while drafting and updates to proposed on awaiting_approval', async () => {
    const stream = createControlledEventStream();
    let current: SeriesDetail = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'drafting',
      activeRunId: 'run_live',
    });

    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesPlanEvents: async () => stream.iterable,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    expect(await screen.findByText('Hidden Balance Sheets')).toBeInTheDocument();

    stream.push({
      type: 'step',
      runId: 'run_live',
      seq: 1,
      traceId: 't1',
      ts: '2026-11-29T10:00:01Z',
      node: 'series.plan.draft',
    });
    expect(await screen.findByText(/series\.plan\.draft/i)).toBeInTheDocument();

    stream.push({
      type: 'step',
      runId: 'run_live',
      seq: 2,
      traceId: 't1',
      ts: '2026-11-29T10:00:02Z',
      node: 'series.plan.review',
    });
    expect(await screen.findByText(/series\.plan\.review/i)).toBeInTheDocument();

    current = PROPOSED_SERIES;
    stream.push({
      type: 'awaiting_approval',
      runId: 'run_live',
      seq: 3,
      traceId: 't1',
      ts: '2026-11-29T10:00:03Z',
      prompt: 'Approve series plan',
    });
    stream.finish();

    expect(await screen.findByRole('button', { name: /Approve Plan/i })).toBeInTheDocument();
  });

  it('[REQ-series-015.S2] displays exact failedTask and failedError with targeted Retry button', async () => {
    const user = userEvent.setup();
    const failedSeries = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'failed',
      activeRunId: 'run_fail',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
    });

    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => failedSeries,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);

    expect(await screen.findByText(/series\.plan\.review/i)).toBeInTheDocument();
    expect(screen.getByText(/Model timeout/i)).toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: /Retry/i });
    await user.click(retryBtn);

    await waitFor(() => {
      expect(spies.seriesRetryPlanTask).toHaveBeenCalledWith({ seriesId: 'ser_1' });
    });
  });
});
