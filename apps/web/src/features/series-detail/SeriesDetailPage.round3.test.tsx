import type { AgentEvent, SeriesDetail } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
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

// ROOT-FIX round 3 web scenarios (specs/changes/series REQ-series-015 M4, M12, N6, N7): D3 (a
// reopened stream that closes with no event) and N-2 (an event of another run).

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

function ev(
  seq: number,
  type: string,
  extra: Record<string, unknown> = {},
  runId = 'run_1',
): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: 't1',
    ts: `2026-11-30T10:00:0${seq}Z`,
    ...extra,
  } as AgentEvent;
}

const drafting = (runId: string): SeriesDetail =>
  makeDefaultSeriesDetail({ id: 'ser_1', planStatus: 'drafting', activeRunId: runId });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('REQ-series-015 live updates never freeze after an empty stream', () => {
  it('[REQ-series-015.S14] a reopened stream that closes with no event keeps reconnecting with backoff', async () => {
    const first = createControlledEventStream();
    const second = createControlledEventStream();
    const third = createControlledEventStream();
    let calls = 0;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => drafting('run_1'),
      seriesPlanEvents: async () => {
        calls += 1;
        return calls === 1 ? first.iterable : calls === 2 ? second.iterable : third.iterable;
      },
    });
    renderPage(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    first.push(ev(1, 'queued'));
    first.push(ev(2, 'step', { node: 'series.plan.draft' }));
    expect(await screen.findByText('series.plan.draft')).toBeInTheDocument();
    first.finish();

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2), {
      timeout: 4000,
    });
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 2 });
    // The reconnected stream opens, then closes with no event (an API restart, a proxy timeout).
    second.finish();

    await waitFor(
      () => expect(screen.getByText(/Reconnecting to live updates/i)).toBeInTheDocument(),
      { timeout: 4000 },
    );
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(3), {
      timeout: 6000,
    });
    expect(spies.seriesPlanEvents.mock.calls[2]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 2 });

    third.push(ev(3, 'step', { node: 'series.plan.review' }));
    expect(await screen.findByText('series.plan.review')).toBeInTheDocument();
    expect(screen.getAllByText('series.plan.review')).toHaveLength(1);
    expect(screen.getAllByText('series.plan.draft')).toHaveLength(1);
    await waitFor(() =>
      expect(screen.queryByText(/Reconnecting to live updates/i)).not.toBeInTheDocument(),
    );
  }, 20_000);

  it('[REQ-series-015.S14] case 2: every reconnected stream closes empty, and the page keeps reconnecting with backoff', async () => {
    const first = createControlledEventStream();
    let calls = 0;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => drafting('run_1'),
      seriesPlanEvents: async () => {
        calls += 1;
        if (calls === 1) return first.iterable;
        const empty = createControlledEventStream();
        empty.finish();
        return empty.iterable;
      },
    });
    renderPage(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    first.push(ev(1, 'queued'));
    first.push(ev(2, 'step', { node: 'series.plan.draft' }));
    expect(await screen.findByText('series.plan.draft')).toBeInTheDocument();
    first.finish();

    await sleep(2500);
    const early = spies.seriesPlanEvents.mock.calls.length;
    expect(early, 'backs off: an empty stream does not reset the wait').toBeLessThanOrEqual(5);

    await waitFor(
      () => expect(spies.seriesPlanEvents.mock.calls.length).toBeGreaterThanOrEqual(5),
      {
        timeout: 8000,
      },
    );
    for (const call of spies.seriesPlanEvents.mock.calls.slice(1)) {
      expect(call[0]).toEqual({ seriesId: 'ser_1', afterSeq: 2 });
    }
    expect(
      screen.getByText(/Planning in progress|Reconnecting to live updates/i),
    ).toBeInTheDocument();
  }, 20_000);
});

describe('REQ-series-015 the page follows exactly one run', () => {
  it('[REQ-series-015.S15] an event from another run is ignored and the page re-reads the series', async () => {
    const run1Stream = createControlledEventStream();
    const run2Stream = createControlledEventStream();
    let current: SeriesDetail = drafting('run_1');
    let calls = 0;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesPlanEvents: async () => {
        calls += 1;
        return calls === 1 ? run1Stream.iterable : run2Stream.iterable;
      },
    });
    renderPage(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    run1Stream.push(ev(1, 'queued'));
    run1Stream.push(ev(2, 'running', { workerId: 'w1' }));
    run1Stream.push(ev(3, 'step', { node: 'series.plan.draft' }));
    expect(await screen.findByText('series.plan.draft')).toBeInTheDocument();
    const readsBefore = spies.seriesGet.mock.calls.length;

    // A rework in another tab made run_2 active; this stream now delivers one of run_2's events.
    current = drafting('run_2');
    run1Stream.push(ev(6, 'step', { node: 'series.plan.revise' }, 'run_2'));
    await sleep(100);
    expect(
      screen.queryByText('series.plan.revise'),
      "run_2's step is never shown as run_1's progress",
    ).not.toBeInTheDocument();

    await waitFor(() => expect(spies.seriesGet.mock.calls.length).toBeGreaterThan(readsBefore), {
      timeout: 2000,
    });
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2), {
      timeout: 4000,
    });
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });

    run2Stream.push(ev(1, 'queued', {}, 'run_2'));
    run2Stream.push(ev(2, 'step', { node: 'series.plan.measure' }, 'run_2'));
    expect(await screen.findByText('series.plan.measure')).toBeInTheDocument();
    expect(screen.queryByText('series.plan.draft')).not.toBeInTheDocument();
    expect(screen.queryByText('series.plan.revise')).not.toBeInTheDocument();
  }, 15_000);
});
