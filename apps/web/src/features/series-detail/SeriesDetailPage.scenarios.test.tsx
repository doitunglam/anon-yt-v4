import type { AgentEvent, SeriesDetail } from '@aio/contract';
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

describe('SeriesDetailPage scenarios', () => {
  it('[REQ-series-014.S3] approves asynchronously via drafting + SSE completion without instant approved mock', async () => {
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
    expect(screen.getByRole('button', { name: /Rework Plan/i })).toBeInTheDocument();
    for (const name of [/Approve Plan/i, /Generate Plan/i, /^Retry$/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('[REQ-series-015.S3] hides Retry button for checklist-exhausted failure and guides owner to Rework Plan', async () => {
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

  it('[REQ-series-007.S4] shows Retry button on a task failure even if reviewRun has a prior failed round', async () => {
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

  function ev(
    runId: string,
    seq: number,
    type: string,
    extra: Record<string, unknown> = {},
  ): AgentEvent {
    return {
      runId,
      seq,
      type,
      traceId: 't1',
      ts: `2026-11-30T10:00:0${seq % 10}Z`,
      ...extra,
    } as AgentEvent;
  }

  it('[REQ-series-014.S4] a series with no plan offers Generate Plan only', async () => {
    const user = userEvent.setup();
    const { client, spies } = createMockApiClient({
      channelsGet: async ({ channelId }) =>
        channelId === 'ch_2'
          ? makeDefaultChannelDetail({
              id: 'ch_2',
              planValidation: { valid: false, refusal: 'No outputs', problems: [] },
            })
          : makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async ({ seriesId }) =>
        makeDefaultSeriesDetail({
          id: seriesId,
          channelId: seriesId === 'ser_2' ? 'ch_2' : 'ch_1',
          planStatus: 'none',
        }),
    });

    const view = renderSeriesDetail('ch_1', 'ser_1', client);
    const generate = await screen.findByRole('button', { name: /Generate Plan/i });
    expect(screen.getByRole('button', { name: /^Edit$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete series/i })).toBeInTheDocument();
    for (const name of [/Approve Plan/i, /Rework Plan/i, /^Retry$/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(spies.seriesPlanEvents).not.toHaveBeenCalled();
    await user.click(generate);
    await waitFor(() => expect(spies.seriesStartPlan).toHaveBeenCalledWith({ seriesId: 'ser_1' }));
    view.unmount();

    renderSeriesDetail('ch_2', 'ser_2', client);
    expect(await screen.findByText(/No outputs/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate Plan/i })).toBeDisabled();
  });

  it('[REQ-series-015.S4] after Retry the page follows the new run only', async () => {
    const user = userEvent.setup();
    const streams = [createControlledEventStream(), createControlledEventStream()];
    let current: SeriesDetail = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'drafting',
      activeRunId: 'run_1',
    });
    let opened = 0;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesPlanEvents: async () => streams[opened++]!.iterable,
      seriesRetryPlanTask: async () => {
        current = {
          ...current,
          planStatus: 'drafting',
          activeRunId: 'run_2',
          failedTask: null,
          failedError: null,
        };
        return { ok: true, runId: 'run_2', failedTask: 'series.plan.draft' };
      },
    });

    renderSeriesDetail('ch_1', 'ser_1', client);
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    streams[0]!.push(ev('run_1', 2, 'step', { node: 'series.plan.draft' }));
    expect(await screen.findByText(/series\.plan\.draft/)).toBeInTheDocument();
    current = {
      ...current,
      planStatus: 'failed',
      failedTask: 'series.plan.draft',
      failedError: 'Model timeout',
    };
    streams[0]!.push(
      ev('run_1', 3, 'failed', { error: 'Model timeout', failedTask: 'series.plan.draft' }),
    );
    streams[0]!.finish();

    await user.click(await screen.findByRole('button', { name: /^Retry$/i }));
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });
    streams[1]!.push(ev('run_2', 2, 'step', { node: 'series.plan.measure' }));
    expect(await screen.findByText(/series\.plan\.measure/)).toBeInTheDocument();
    expect(screen.queryByText(/series\.plan\.draft/)).not.toBeInTheDocument();
  });

  it('[REQ-series-015.S5] a dropped stream reconnects after the last seen event', async () => {
    const streams = [createControlledEventStream(), createControlledEventStream()];
    let opened = 0;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () =>
        makeDefaultSeriesDetail({
          id: 'ser_1',
          channelId: 'ch_1',
          planStatus: 'drafting',
          activeRunId: 'run_1',
        }),
      seriesPlanEvents: async () => streams[Math.min(opened++, 1)]!.iterable,
    });

    renderSeriesDetail('ch_1', 'ser_1', client);
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    streams[0]!.push(ev('run_1', 1, 'queued'));
    streams[0]!.push(ev('run_1', 2, 'running', { workerId: 'w1' }));
    streams[0]!.push(ev('run_1', 3, 'step', { node: 'series.plan.draft' }));
    expect(await screen.findByText(/series\.plan\.draft/)).toBeInTheDocument();
    streams[0]!.finish();

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 3 });
    streams[1]!.push(ev('run_1', 4, 'step', { node: 'series.plan.review' }));
    expect(await screen.findByText(/series\.plan\.review/)).toBeInTheDocument();
    expect(screen.getAllByText(/series\.plan\.draft/)).toHaveLength(1);
    expect(screen.getAllByText(/series\.plan\.review/)).toHaveLength(1);
  });

  it('[REQ-series-015.S6] Rework is offered while a plan run is drafting', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'drafting',
      activeRunId: 'run_1',
    });
    const stream1 = createControlledEventStream();
    const stream2 = createControlledEventStream();
    let streamCalls = 0;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesPlanEvents: async () => {
        streamCalls += 1;
        return streamCalls === 1 ? stream1.iterable : stream2.iterable;
      },
      seriesReworkPlan: async () => {
        current = { ...current, activeRunId: 'run_2' };
        return { runId: 'run_2', series: current };
      },
    });

    renderSeriesDetail('ch_1', 'ser_1', client);
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    await user.type(await screen.findByLabelText(/Rework notes/i), 'Different angle');
    await user.click(screen.getByRole('button', { name: /Rework Plan/i }));

    await waitFor(() =>
      expect(spies.seriesReworkPlan).toHaveBeenCalledWith({
        seriesId: 'ser_1',
        notes: 'Different angle',
      }),
    );
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    stream1.finish();
    stream2.finish();
  });

  it('[REQ-series-015.S7] a second click while an action is pending sends nothing', async () => {
    const user = userEvent.setup();
    let resolveApprove!: () => void;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => PROPOSED_SERIES,
      seriesApprovePlan: () =>
        new Promise((resolve) => {
          resolveApprove = () => resolve({ ok: true, runId: 'run_1' });
        }),
    });

    renderSeriesDetail('ch_1', 'ser_1', client);
    await user.click(await screen.findByRole('button', { name: /Approve Plan/i }));
    await waitFor(() => expect(spies.seriesApprovePlan).toHaveBeenCalledTimes(1));

    const approving = screen.getByRole('button', { name: /Approving|Approve Plan/i });
    const del = screen.getByRole('button', { name: /Delete series/i });
    expect(approving).toBeDisabled();
    expect(del).toBeDisabled();
    await user.click(approving);
    await user.click(del);

    expect(spies.seriesApprovePlan).toHaveBeenCalledTimes(1);
    expect(spies.seriesDelete).not.toHaveBeenCalled();
    resolveApprove();
  });

  it('[REQ-series-015.S8] a failed re-read after a confirmed action is not shown as a failed action', async () => {
    const user = userEvent.setup();
    let approved = false;
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => {
        if (approved) throw new Error('Network down');
        return PROPOSED_SERIES;
      },
      seriesApprovePlan: async () => {
        approved = true;
        return { ok: true, runId: 'run_1' };
      },
    });

    renderSeriesDetail('ch_1', 'ser_1', client);
    await user.click(await screen.findByRole('button', { name: /Approve Plan/i }));

    expect(
      await screen.findByText('Plan approved, but refresh failed: Network down'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Could not approve plan/i)).not.toBeInTheDocument();
  });
});
