import type { AgentEvent, SeriesDetail } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import { createFakeSeriesServer } from '../../test/fake-series-server';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../test/mock-api';
import { SeriesDetailPage } from './SeriesDetailPage';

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
  expect(await screen.findByText('The Lease Illusion', {}, { timeout: 3000 })).toBeInTheDocument();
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
