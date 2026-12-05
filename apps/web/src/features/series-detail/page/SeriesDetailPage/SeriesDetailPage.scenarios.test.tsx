import type { AgentEvent, SeriesDetail } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { ToastProvider } from '../../../../shared/ui';
import { createFakeSeriesServer } from '../../../../test/fake-series-server';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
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
    const { client, spies } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesReworkPlan: async () => {
        current = { ...current, activeRunId: 'run_2' };
        return { runId: 'run_2', series: current };
      },
    });

    renderSeriesDetail('ch_1', 'ser_1', client);
    await user.type(await screen.findByLabelText(/Rework notes/i), 'Different angle');
    await user.click(screen.getByRole('button', { name: /Rework Plan/i }));

    await waitFor(() =>
      expect(spies.seriesReworkPlan).toHaveBeenCalledWith({
        seriesId: 'ser_1',
        notes: 'Different angle',
      }),
    );
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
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

// Moved verbatim from the former round-named file of this target (test-plan.md: merge & delete);
// its own helpers stay scoped to this block.
describe('SeriesDetailPage pending actions and approve replay', () => {
  // ROOT-FIX round 2 web scenarios (specs/changes/series REQ-series-015 M4, M6, M8–M11).
  // S9/S10 use a fake server whose stream really replays stored events (docs/spec-standard.md §3:
  // the replay of the pre-approve awaiting_approval is not mocked away).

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

  const EPISODES: SeriesDetail['episodes'] = PLAN.episodes.map((ep) => ({
    id: `ep_${ep.order}`,
    seriesId: 'ser_1',
    channelId: 'ch_1',
    ...ep,
    status: 'planned' as const,
    createdAt: '2026-11-30T10:00:09Z',
    updatedAt: '2026-11-30T10:00:09Z',
  }));

  const FIELD_DEFINITIONS: SeriesDetail['fieldDefinitions'] = [
    {
      key: 'target_audience',
      label: 'Target Audience',
      level: 'series',
      kind: 'text',
      filledBy: 'owner',
      instruction: '',
      givenTo: [],
      removed: false,
    },
  ];

  const PRE_PAUSE = [
    { type: 'queued' },
    { type: 'running', workerId: 'w1' },
    { type: 'step', node: 'series.plan.draft', detail: 'Round 1' },
    { type: 'step', node: 'series.plan.review', detail: 'Round 1' },
  ];

  function clientFor(server: ReturnType<typeof createFakeSeriesServer>) {
    return createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: () => server.get(),
      seriesApprovePlan: () => server.approvePlan(),
      seriesPlanEvents: (input, options) => server.planEvents(input, options),
    });
  }

  /** Worker side after approve: resume, materialize, then complete (series + event together). */
  async function finishAfterApprove(server: ReturnType<typeof createFakeSeriesServer>) {
    server.commit('run_1', { type: 'resumed', approved: true });
    server.commit('run_1', { type: 'step', node: 'series.plan.materialize', detail: 'Round 1' });
    expect(await screen.findByText('series.plan.materialize')).toBeInTheDocument();
    server.commit(
      'run_1',
      { type: 'completed', output: 'Series plan approved with 2 planned episodes' },
      { planStatus: 'approved', episodes: EPISODES },
    );
  }

  async function expectApproved() {
    expect(
      await screen.findByText('The Lease Illusion', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Pension Time Bombs')).toBeInTheDocument();
    expect(screen.getAllByText(/^Approved$/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Planning in progress/i)).not.toBeInTheDocument();
  }

  describe('SeriesDetailPage round-2 scenarios', () => {
    it('[REQ-series-015.S9] after Approve the page resubscribes after the last seq it saw and reaches Approved', async () => {
      const user = userEvent.setup();
      const server = createFakeSeriesServer(
        makeDefaultSeriesDetail({ id: 'ser_1', planStatus: 'drafting', activeRunId: 'run_1' }),
        { run_1: PRE_PAUSE },
        { duplicateLastBeforeAfterSeq: true },
      );
      const { client, spies } = clientFor(server);
      renderPage(client);

      expect(await screen.findByText('series.plan.review')).toBeInTheDocument();
      server.commit(
        'run_1',
        { type: 'awaiting_approval', prompt: 'Approve series plan' },
        { planStatus: 'proposed', plan: PLAN, reviewRun: PASSED },
      );
      const approve = await screen.findByRole('button', { name: /Approve Plan/i });
      const seenBeforeApprove = server.events('run_1').at(-1)!.seq;
      expect(seenBeforeApprove).toBe(5);

      await user.click(approve);
      await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
      expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 5 });
      await waitFor(() => expect(server.subscriptions()[1]?.replayDone).toBe(true));

      await finishAfterApprove(server);
      await expectApproved();
    });

    it('[REQ-series-015.S10] opened on a proposed plan, the replayed awaiting_approval does not freeze the page after Approve', async () => {
      const user = userEvent.setup();
      const server = createFakeSeriesServer(
        makeDefaultSeriesDetail({
          id: 'ser_1',
          planStatus: 'proposed',
          activeRunId: 'run_1',
          plan: PLAN,
          reviewRun: PASSED,
        }),
        { run_1: [...PRE_PAUSE, { type: 'awaiting_approval', prompt: 'Approve series plan' }] },
      );
      const { client, spies } = clientFor(server);
      renderPage(client);

      await user.click(await screen.findByRole('button', { name: /Approve Plan/i }));
      await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
      // The stream replays seq 1–5, including the pre-approve awaiting_approval.
      await waitFor(() => expect(server.subscriptions()[0]?.replayDone).toBe(true));
      await new Promise((resolve) => setTimeout(resolve, 50));

      await finishAfterApprove(server);
      await expectApproved();
    });

    describe('[REQ-series-015.S11] every action control is disabled while any action is pending', () => {
      const CONTROLS: Array<[string, RegExp]> = [
        ['edit', /^(Edit|Cancel edit)$/],
        ['save changes', /^Save changes$/],
        ['delete', /^Delete series$/],
        ['generate', /Generate Plan/],
        ['approve', /Approve Plan|Approving/],
        ['rework', /Rework Plan/],
        ['retry', /^Retry$/],
        ['save fields', /Save custom fields|^Saving…$/],
      ];

      const never = () => new Promise<never>(() => {});

      function setupCase(series: SeriesDetail) {
        return createMockApiClient({
          channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
          seriesGet: async () => series,
          seriesUpdate: never,
          seriesDelete: never,
          seriesStartPlan: never,
          seriesApprovePlan: never,
          seriesReworkPlan: never,
          seriesRetryPlanTask: never,
          channelsSetFieldValues: never,
        });
      }

      type Spies = ReturnType<typeof createMockApiClient>['spies'];
      const actionSpies = (spies: Spies) => ({
        update: spies.seriesUpdate,
        delete: spies.seriesDelete,
        start: spies.seriesStartPlan,
        approve: spies.seriesApprovePlan,
        rework: spies.seriesReworkPlan,
        retry: spies.seriesRetryPlanTask,
        fields: spies.channelsSetFieldValues,
      });

      async function checkPending(
        series: SeriesDetail,
        pending: keyof ReturnType<typeof actionSpies>,
        trigger: RegExp,
        expectedShown: string[],
      ) {
        const user = userEvent.setup();
        const { client, spies } = setupCase(series);
        const view = renderPage(client);
        await user.click(await screen.findByRole('button', { name: /^Edit$/ }));
        await user.type(screen.getByLabelText(/Rework notes/i), 'Sharper angle');
        await user.click(screen.getByRole('button', { name: trigger }));
        await waitFor(() => expect(actionSpies(spies)[pending]).toHaveBeenCalledTimes(1));

        const shown: string[] = [];
        const enabled: string[] = [];
        for (const [name, pattern] of CONTROLS) {
          const button = screen.queryByRole('button', { name: pattern });
          if (!button) continue;
          shown.push(name);
          if (!(button as HTMLButtonElement).disabled) enabled.push(name);
        }
        expect(shown).toEqual(expect.arrayContaining(expectedShown));
        expect({ pending, enabled }).toEqual({ pending, enabled: [] });

        for (const [, pattern] of CONTROLS) {
          const button = screen.queryByRole('button', { name: pattern });
          if (button) await user.click(button);
        }
        const calls = Object.fromEntries(
          Object.entries(actionSpies(spies)).map(([k, spy]) => [k, spy.mock.calls.length]),
        );
        expect(calls).toEqual({
          update: 0,
          delete: 0,
          start: 0,
          approve: 0,
          rework: 0,
          retry: 0,
          fields: 0,
          [pending]: 1,
        });
        view.unmount();
      }

      const FAILED_TASK = makeDefaultSeriesDetail({
        id: 'ser_1',
        planStatus: 'failed',
        activeRunId: 'run_1',
        failedTask: 'series.plan.draft',
        failedError: 'Model timeout',
        fieldDefinitions: FIELD_DEFINITIONS,
        fieldValues: { target_audience: 'Retail investors' },
      });
      const SHOWN_FAILED = [
        'edit',
        'save changes',
        'delete',
        'generate',
        'rework',
        'retry',
        'save fields',
      ];

      it('[REQ-series-015.S11] case A: a task-failed series, each action pending in turn', async () => {
        const cases: Array<[keyof ReturnType<typeof actionSpies>, RegExp]> = [
          ['update', /^Save changes$/],
          ['delete', /^Delete series$/],
          ['start', /Generate Plan/],
          ['rework', /Rework Plan/],
          ['retry', /^Retry$/],
          ['fields', /Save custom fields/],
        ];
        for (const [pending, trigger] of cases) {
          await checkPending(FAILED_TASK, pending, trigger, SHOWN_FAILED);
        }
      }, 30_000);

      it('[REQ-series-015.S11] case B: a proposed series while the approve is pending', async () => {
        await checkPending(
          makeDefaultSeriesDetail({
            id: 'ser_1',
            planStatus: 'proposed',
            activeRunId: 'run_1',
            plan: PLAN,
            reviewRun: PASSED,
            fieldDefinitions: FIELD_DEFINITIONS,
          }),
          'approve',
          /Approve Plan/,
          ['edit', 'save changes', 'delete', 'approve', 'rework', 'save fields'],
        );
      }, 15_000);
    });

    function ev(seq: number, type: string, extra: Record<string, unknown> = {}): AgentEvent {
      return {
        runId: 'run_1',
        seq,
        type,
        traceId: 't1',
        ts: `2026-11-30T10:00:0${seq}Z`,
        ...extra,
      } as AgentEvent;
    }

    const DRAFTING = makeDefaultSeriesDetail({
      id: 'ser_1',
      planStatus: 'drafting',
      activeRunId: 'run_1',
    });

    it('[REQ-series-015.S12] a failed reconnect is retried with backoff and the page shows that it is reconnecting', async () => {
      const first = createControlledEventStream();
      const third = createControlledEventStream();
      let releaseThird!: () => void;
      const thirdOpened = new Promise<void>((resolve) => (releaseThird = resolve));
      let calls = 0;
      const { client, spies } = createMockApiClient({
        channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
        seriesGet: async () => DRAFTING,
        seriesPlanEvents: async () => {
          calls += 1;
          if (calls === 1) return first.iterable;
          if (calls === 2) throw new Error('Network down');
          await thirdOpened;
          return third.iterable;
        },
      });
      renderPage(client);

      await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
      first.push(ev(1, 'queued'));
      first.push(ev(2, 'running', { workerId: 'w1' }));
      first.push(ev(3, 'step', { node: 'series.plan.draft' }));
      expect(await screen.findByText('series.plan.draft')).toBeInTheDocument();
      first.finish();

      await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(3), {
        timeout: 4000,
      });
      expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 3 });
      expect(spies.seriesPlanEvents.mock.calls[2]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 3 });
      expect(screen.getByText(/Reconnecting to live updates/i)).toBeInTheDocument();

      releaseThird();
      third.push(ev(4, 'step', { node: 'series.plan.review' }));
      expect(await screen.findByText('series.plan.review')).toBeInTheDocument();
      expect(screen.getAllByText('series.plan.draft')).toHaveLength(1);
      expect(screen.getAllByText('series.plan.review')).toHaveLength(1);
      await waitFor(() =>
        expect(screen.queryByText(/Reconnecting to live updates/i)).not.toBeInTheDocument(),
      );
    });

    it('[REQ-series-015.S13] a failed first subscribe is retried', async () => {
      const second = createControlledEventStream();
      let calls = 0;
      const { client, spies } = createMockApiClient({
        channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
        seriesGet: async () => DRAFTING,
        seriesPlanEvents: async () => {
          calls += 1;
          if (calls === 1) throw new Error('Network down');
          return second.iterable;
        },
      });
      renderPage(client);

      await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2), {
        timeout: 4000,
      });
      expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });
      second.push(ev(2, 'step', { node: 'series.plan.draft' }));
      expect(await screen.findByText('series.plan.draft')).toBeInTheDocument();
    });
  });
});

// Moved verbatim from the former round-named file of this target (test-plan.md: merge & delete);
// its own helpers stay scoped to this block.
describe('SeriesDetailPage live updates', () => {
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
});

// Moved verbatim from the former round-named file of this target (test-plan.md: merge & delete);
// its own helpers stay scoped to this block.
describe('SeriesDetailPage re-read after an action error', () => {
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
});
