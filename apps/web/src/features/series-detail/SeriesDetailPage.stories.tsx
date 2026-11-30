import { useEffect, type ReactNode } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { AgentEvent, FieldDefinition, SeriesDetail } from '@aio/contract';
import preview from '../../../.storybook/preview';
import { createFakeSeriesServer, type FakeSeriesServer } from '../../test/fake-series-server';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../test/mock-api';
import { SeriesDetailPage } from './SeriesDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-series-014/015: one story per detail-page state, each
 * with a `play` interaction test.
 *
 * Every story runs against a stateful client — either the replaying series server
 * (`src/test/fake-series-server.ts`, which streams the stored events of a run and then live ones the way
 * the API does) or a mock client whose one call is held, fails or changes state. Live states such as
 * `Drafting` therefore render from real SSE replay instead of a mocked-away stream.
 */

/** A series-level custom field the page renders as a text input. */
const TEXT_FIELD: FieldDefinition = {
  key: 'target_audience',
  label: 'Target audience',
  level: 'series',
  kind: 'text',
  filledBy: 'owner',
  instruction: 'Who this series is for',
  givenTo: [],
  removed: false,
};

/** A series-level custom field the page renders as a textarea. */
const LINES_FIELD: FieldDefinition = {
  key: 'angle_notes',
  label: 'Angle notes',
  level: 'series',
  kind: 'lines',
  filledBy: 'owner',
  instruction: 'Directions to explore',
  givenTo: [],
  removed: false,
};

/** The four passing review checks the proposed / approved states show. */
const PASSING_CHECKS = [
  { criterion: 'Premise is specific', passed: true, note: '' },
  { criterion: 'Promise is measurable', passed: true, note: '' },
  { criterion: 'Episodes build on each other', passed: true, note: '' },
  { criterion: 'Each episode has a question', passed: true, note: '' },
];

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
    {
      order: 3,
      title: 'Off-Balance-Sheet Magic',
      question: 'Which structures never reach the balance sheet?',
      pitch: 'Trace a special-purpose entity.',
      demand: 'High',
      surprise: 'Nothing on the books',
      cost: 'Medium',
    },
  ],
};

/** The three planned episodes the approved state shows, in order. */
function materializedEpisodes(): SeriesDetail['episodes'] {
  return PLAN.episodes.map((ep) => ({
    id: `ep_${ep.order}`,
    seriesId: 'ser_1',
    channelId: 'ch_1',
    ...ep,
    status: 'planned' as const,
    createdAt: '2026-11-30T10:00:07Z',
    updatedAt: '2026-11-30T10:00:07Z',
  }));
}

const PASSING_REVIEW: NonNullable<SeriesDetail['reviewRun']> = {
  passed: true,
  rounds: [{ round: 1, allPassed: true, checks: PASSING_CHECKS }],
};

/** A proposed series with a passing checklist and no planned episodes yet. */
const PROPOSED_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  topic: 'How off-balance-sheet leases distort leverage ratios',
  episodeCount: 3,
  planStatus: 'proposed',
  activeRunId: 'run_1',
  plan: PLAN,
  reviewRun: PASSING_REVIEW,
  fieldDefinitions: [TEXT_FIELD, LINES_FIELD],
  fieldValues: { target_audience: 'Retail investors', angle_notes: ['Leases', 'Pensions'] },
});

/** An approved series whose plan materialized into three ordered planned episodes. */
const APPROVED_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  ...PROPOSED_SERIES,
  planStatus: 'approved',
  episodes: materializedEpisodes(),
});

/** A drafting series on `run_1`, before the stream delivered anything. */
const DRAFTING_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  topic: 'How off-balance-sheet leases distort leverage ratios',
  episodeCount: 3,
  planStatus: 'drafting',
  activeRunId: 'run_1',
  fieldDefinitions: [TEXT_FIELD, LINES_FIELD],
});

/** A task-failed series whose Retry is offered. */
const FAILED_TASK_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  episodeCount: 3,
  planStatus: 'failed',
  activeRunId: 'run_1',
  failedTask: 'series.plan.review',
  failedError: 'Model timeout',
  fieldDefinitions: [TEXT_FIELD, LINES_FIELD],
});

/** A checklist-exhausted failure: no Retry, and the banner points at Rework. */
const FAILED_CHECKLIST_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  episodeCount: 3,
  planStatus: 'failed',
  activeRunId: 'run_2',
  failedTask: 'series.plan.review',
  failedError: 'Checklist did not pass after 3 rounds',
  reviewRun: {
    passed: false,
    rounds: [
      {
        round: 3,
        allPassed: false,
        checks: [{ criterion: 'Premise is specific', passed: false, note: 'Still too vague' }],
      },
    ],
  },
});

/** A series in `none`, ready to start a plan. */
const NONE_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  topic: 'How off-balance-sheet leases distort leverage ratios',
  episodeCount: 3,
  planStatus: 'none',
  fieldDefinitions: [TEXT_FIELD, LINES_FIELD],
});

/** An `AgentEvent` with the base fields filled in. */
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
    traceId: 't_story',
    ts: `2026-11-30T10:00:0${seq % 10}Z`,
    ...extra,
  } as AgentEvent;
}

/** The channel the detail page reads for plan readiness: a finance channel with a valid plan. */
function validChannel(): ReturnType<typeof makeDefaultChannelDetail> {
  return makeDefaultChannelDetail({ id: 'ch_1', name: 'Anon Analyst' });
}

/** Overrides the mock client accepts, used to make one call fail, hold or change the story server. */
type ClientOverrides = Parameters<typeof createMockApiClient>[0];

/**
 * A client over a fresh fake replay server for `initial` and `stored` events. The server answers
 * `series.get`, `series.approvePlan` and `series.planEvents` from its own state, so the page SSE
 * subscription follows real replay; `extra` adds the per-story override of any other call.
 */
function replayClient(
  initial: SeriesDetail,
  stored: Record<string, AgentEvent[]> = {},
  extra?: (server: FakeSeriesServer) => ClientOverrides,
) {
  return () => {
    const server = createFakeSeriesServer(initial, stored);
    return createMockApiClient({
      channelsGet: async () => validChannel(),
      seriesGet: () => server.get(),
      seriesApprovePlan: () => server.approvePlan(),
      seriesPlanEvents: (input, options) => server.planEvents(input, options),
      ...extra?.(server),
    }).client;
  };
}

/** Spies of the last-mounted `ReconnectingBanner` client, read back in `play`. */
let reconnectingSpies: ReturnType<typeof createMockApiClient>['spies'];

/**
 * A per-mount fake replay server for a story whose `play` drives a transition: `parameters.apiClient`
 * builds it on mount, the mount driver reads it back, and `play` asserts on what it shows. `extra`
 * adds the per-story override of any call the replay server does not answer itself.
 */
function storyServer(
  make: () => FakeSeriesServer,
  extra?: (server: FakeSeriesServer) => ClientOverrides,
) {
  const holder: { current: FakeSeriesServer | null; done: Promise<void> } = {
    current: null,
    done: Promise.resolve(),
  };
  return {
    parameters: {
      apiClient: () => {
        holder.current = make();
        const server = holder.current;
        return createMockApiClient({
          channelsGet: async () => validChannel(),
          seriesGet: () => server.get(),
          seriesApprovePlan: () => server.approvePlan(),
          seriesPlanEvents: (input, options) => server.planEvents(input, options),
          ...extra?.(server),
        }).client;
      },
    },
    server: (): FakeSeriesServer => {
      if (!holder.current) throw new Error('The story series server was not mounted.');
      return holder.current;
    },
    /** Runs the mount driver for this mount and remembers its completion. */
    drive: (run: (server: FakeSeriesServer) => Promise<void>): void => {
      holder.done = run(holder.current!);
      void holder.done;
    },
  };
}

/** Runs one mount driver after mount, so the story renders the state the driver produces. */
function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useEffect(() => {
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children}</>;
}

/** A `render` that mounts the page through one mount driver of the story's fake server. */
function driven(
  server: ReturnType<typeof storyServer>,
  run: (api: FakeSeriesServer) => Promise<void>,
) {
  return () => (
    <Mounted drive={() => server.drive(run)}>
      <SeriesDetailPage channelId="ch_1" seriesId="ser_1" />
    </Mounted>
  );
}

const meta = preview.meta({
  title: 'Features/SeriesDetailPage',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
});

/** [REQ-series-014.S1] The series read is still in flight: the page shows its loading card. */
export const Loading = meta.story({
  name: '[REQ-series-014.S1] Loading',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsGet: async () => validChannel(),
        seriesGet: () => new Promise(() => {}),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading series…')).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Delete series' })).toBeNull();
  },
});

/** [REQ-series-014.S1] The series read failed: the error alert replaces the page, no actions. */
export const LoadError = meta.story({
  name: '[REQ-series-014.S1] Load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsGet: async () => validChannel(),
        seriesGet: () => Promise.reject(new Error('API is unreachable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const alert = await canvas.findByRole('alert');
    await expect(alert).toHaveTextContent('Could not load series.');
    for (const name of ['Edit', 'Delete series', 'Generate Plan', 'Approve Plan']) {
      await expect(canvas.queryByRole('button', { name })).toBeNull();
    }
  },
});

/**
 * [REQ-series-014.S4] A series with no plan on a valid channel: Generate Plan and the metadata
 * actions only, and no live-progress card because no stream is opened.
 */
export const EmptyNonePlanValid = meta.story({
  name: '[REQ-series-014.S4] Empty none plan valid',
  parameters: { apiClient: replayClient(NONE_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header, plan, checklist and episodes cards render', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Hidden Balance Sheets' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('None')).toBeInTheDocument();
      await expect(canvas.getByText('Target: 3 episodes')).toBeInTheDocument();
      await expect(canvas.getByText('No plan drafted yet.')).toBeInTheDocument();
      await expect(canvas.getByText('No checklist review recorded yet.')).toBeInTheDocument();
      await expect(
        canvas.getByText(
          'No planned episodes yet. Approve a passing series plan to materialize episodes.',
        ),
      ).toBeInTheDocument();
    });

    await step('only Generate Plan, Edit and Delete series are offered', async () => {
      await expect(canvas.getByRole('button', { name: 'Generate Plan' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Edit' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Delete series' })).toBeEnabled();
      for (const name of ['Approve Plan', 'Rework Plan', 'Retry']) {
        await expect(canvas.queryByRole('button', { name })).toBeNull();
      }
      await expect(canvas.queryByLabelText('Live planning progress')).toBeNull();
    });
  },
});

/**
 * [REQ-series-014.S4] The channel plan is refused with `"No outputs"`: the refusal alert shows and
 * Generate Plan and Rework Plan are disabled.
 */
export const EmptyNoneChannelInvalid = meta.story({
  name: '[REQ-series-014.S4] Empty none channel invalid',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsGet: async () =>
          makeDefaultChannelDetail({
            id: 'ch_1',
            planValidation: { valid: false, refusal: 'No outputs', problems: [] },
          }),
        seriesGet: async () => NONE_SERIES,
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the refusal alert names the channel plan problem', async () => {
      const alert = await canvas.findByRole('alert');
      await expect(alert).toHaveTextContent('Channel output plan is not ready: No outputs');
    });

    await step('Generate Plan is disabled and no Rework form is offered for a none plan', async () => {
      await expect(await canvas.findByRole('button', { name: 'Generate Plan' })).toBeDisabled();
      await expect(canvas.queryByRole('button', { name: 'Rework Plan' })).toBeNull();
    });
  },
});

/**
 * [REQ-series-015.S1][REQ-series-015.S6] While drafting, the page streams its steps in order
 * and offers Rework while the plan is still being written.
 *
 * The stored events replay through the fake series server exactly as the API replays them, so the
 * live-steps list is the page own subscription, not a fixture.
 */
export const DraftingLiveSteps = meta.story({
  name: '[REQ-series-015.S1][REQ-series-015.S6] Drafting live steps',
  parameters: {
    apiClient: replayClient(DRAFTING_SERIES, {
      run_1: [
        ev('run_1', 1, 'queued'),
        ev('run_1', 2, 'running', { workerId: 'w1' }),
        ev('run_1', 3, 'step', { node: 'series.plan.draft' }),
        ev('run_1', 4, 'step', { node: 'series.plan.review' }),
      ],
    }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the live progress card names every step in order', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Hidden Balance Sheets' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Planning in progress')).toBeInTheDocument();
      await expect(await canvas.findByText('series.plan.draft')).toBeInTheDocument();
      await expect(await canvas.findByText('series.plan.review')).toBeInTheDocument();
      const steps = canvas
        .getByRole('region', { name: 'Live planning progress' })
        .querySelectorAll('li code');
      await expect(steps).toHaveLength(2);
      await expect(steps[0]).toHaveTextContent('series.plan.draft');
      await expect(steps[1]).toHaveTextContent('series.plan.review');
    });

    await step('Rework is offered while drafting and Approve Plan is not', async () => {
      await expect(canvas.getByRole('button', { name: 'Rework Plan' })).toBeDisabled();
      await expect(canvas.getByLabelText('Rework notes')).toHaveValue('');
      await expect(canvas.queryByRole('button', { name: 'Approve Plan' })).toBeNull();
    });
  },
});

/**
 * [REQ-series-015.S5][REQ-series-015.S12] A dropped stream reconnects after the last seen seq and
 * the page shows `Reconnecting to live updates…` while no stream is open.
 *
 * The first `series.planEvents` call returns a stream that delivers seq 1–3 and then closes with no
 * terminal event; the page re-subscribes with `afterSeq: 3` and that reconnect stays open, so the
 * screenshot is the reconnecting status a person sees between streams.
 */
export const ReconnectingBanner = meta.story({
  name: '[REQ-series-015.S5][REQ-series-015.S12] Reconnecting banner',
  parameters: {
    apiClient: () => {
      const stream = createControlledEventStream();
      let opened = 0;
      const { client, spies } = createMockApiClient({
        channelsGet: async () => validChannel(),
        seriesGet: async () => DRAFTING_SERIES,
        seriesPlanEvents: async () => {
          opened += 1;
          if (opened === 1) {
            stream.push(ev('run_1', 1, 'queued'));
            stream.push(ev('run_1', 2, 'running', { workerId: 'w1' }));
            stream.push(ev('run_1', 3, 'step', { node: 'series.plan.draft' }));
            stream.finish();
            return stream.iterable;
          }
          // The reconnect never resolves: the page stays in its reconnecting state.
          return new Promise<AsyncIterable<AgentEvent>>(() => {});
        },
      });
      reconnectingSpies = spies;
      return client;
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the reconnecting status replaces the live-steps title', async () => {
      await expect(await canvas.findByText('Reconnecting to live updates…')).toBeInTheDocument();
      await expect(canvas.queryByText('Planning in progress')).toBeNull();
      await expect(
        canvas.getByRole('region', { name: 'Live planning progress' }),
      ).toBeInTheDocument();
    });

    await step('seq 1–3 were shown once and the reconnect resumes after seq 3', async () => {
      await waitFor(() =>
        expect(reconnectingSpies.seriesPlanEvents.mock.calls).toHaveLength(2),
      );
      await expect(reconnectingSpies.seriesPlanEvents.mock.calls[0]![0]).toEqual({
        seriesId: 'ser_1',
      });
      await expect(reconnectingSpies.seriesPlanEvents.mock.calls[1]![0]).toEqual({
        seriesId: 'ser_1',
        afterSeq: 3,
      });
      await expect(canvas.getAllByText('series.plan.draft')).toHaveLength(1);
    });
  },
});

/** [REQ-series-014.S1] A proposed series: premise, promise, 4 passing checks and Approve Plan. */
export const PopulatedProposed = meta.story({
  name: '[REQ-series-014.S1] Populated proposed',
  parameters: { apiClient: replayClient(PROPOSED_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header names the series, its status and its target', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Hidden Balance Sheets' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Proposed')).toBeInTheDocument();
      await expect(canvas.getByText('Target: 3 episodes')).toBeInTheDocument();
    });

    await step('the plan shows its premise and viewer promise', async () => {
      await expect(
        canvas.getByText('Public companies hide debt in operating leases.'),
      ).toBeInTheDocument();
      await expect(
        canvas.getByText('Spot real leverage in any 10-K in 5 minutes.'),
      ).toBeInTheDocument();
    });

    await step('only this series checklist round shows, every item ticked', async () => {
      await expect(canvas.getByText('Round 1 — Passed')).toBeInTheDocument();
      for (const criterion of [
        'Premise is specific',
        'Promise is measurable',
        'Episodes build on each other',
        'Each episode has a question',
      ]) {
        await expect(canvas.getByText(criterion)).toBeInTheDocument();
      }
      await expect(canvas.getAllByText('Pass')).toHaveLength(4);
      await expect(canvas.queryByText('Fail')).toBeNull();
    });

    await step('the planned episodes card is still empty before approval', async () => {
      await expect(
        canvas.getByText(
          'No planned episodes yet. Approve a passing series plan to materialize episodes.',
        ),
      ).toBeInTheDocument();
    });

    await step('Approve Plan is offered and Rework waits for notes', async () => {
      await expect(canvas.getByRole('button', { name: 'Approve Plan' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Rework Plan' })).toBeDisabled();
    });

    await step('the series custom fields carry their saved values', async () => {
      await expect(canvas.getByLabelText('Target audience')).toHaveValue('Retail investors');
      await expect(canvas.getByLabelText('Angle notes')).toHaveValue('Leases\nPensions');
    });
  },
});

/**
 * [REQ-series-014.S3] An approved series: three ordered planned episodes, Rework only, and no
 * Approve Plan, Generate Plan or Retry.
 */
export const PopulatedApprovedWithEpisodes = meta.story({
  name: '[REQ-series-014.S3] Populated approved with episodes',
  parameters: { apiClient: replayClient(APPROVED_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header reads Approved', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Hidden Balance Sheets' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Approved')).toBeInTheDocument();
    });

    await step('the three planned episodes render in order with their questions', async () => {
      const episodes = canvas
        .getByRole('heading', { name: 'Planned Episodes' })
        .closest('section')!
        .querySelectorAll('li');
      await expect(episodes).toHaveLength(3);
      await expect(episodes[0]).toHaveTextContent('#1');
      await expect(episodes[0]).toHaveTextContent('The Lease Illusion');
      await expect(episodes[1]).toHaveTextContent('#2');
      await expect(episodes[1]).toHaveTextContent('Pension Time Bombs');
      await expect(episodes[2]).toHaveTextContent('#3');
      await expect(episodes[2]).toHaveTextContent('Off-Balance-Sheet Magic');
      await expect(
        canvas.getByText(/How do operating leases distort debt ratios\?/),
      ).toBeInTheDocument();
      await expect(
        canvas
          .getByRole('heading', { name: 'Planned Episodes' })
          .closest('section')!
          .querySelectorAll('.badge'),
      ).toHaveLength(3);
    });

    await step('Rework is offered and Approve, Generate and Retry are not', async () => {
      await expect(canvas.getByRole('button', { name: 'Rework Plan' })).toBeDisabled();
      for (const name of ['Approve Plan', 'Generate Plan', 'Retry']) {
        await expect(canvas.queryByRole('button', { name })).toBeNull();
      }
    });
  },
});

/** [REQ-series-015.S2] A task failure: the banner names the task and the error, Retry is offered. */
export const FailedTaskWithRetry = meta.story({
  name: '[REQ-series-015.S2] Failed task with retry',
  parameters: { apiClient: replayClient(FAILED_TASK_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the failure banner names the failed task and the error', async () => {
      await expect(await canvas.findByText('Planning failed')).toBeInTheDocument();
      await expect(canvas.getByText('series.plan.review')).toBeInTheDocument();
      await expect(canvas.getByText('Model timeout')).toBeInTheDocument();
    });

    await step('Retry is offered for a task failure and Approve Plan is not', async () => {
      await expect(canvas.getByRole('button', { name: 'Retry' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Approve Plan' })).toBeNull();
    });
  },
});

/**
 * [REQ-series-014.S2][REQ-series-015.S3] A checklist-exhausted failure: the unticked item with its
 * note, no Approve Plan and no Retry, and the banner points at Rework Plan.
 */
export const FailedChecklistExhausted = meta.story({
  name: '[REQ-series-014.S2][REQ-series-015.S3] Failed checklist exhausted',
  parameters: { apiClient: replayClient(FAILED_CHECKLIST_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the checklist shows the failing item with its note', async () => {
      await expect(await canvas.findByText('Round 3 — Needs revision')).toBeInTheDocument();
      await expect(canvas.getByText('Premise is specific')).toBeInTheDocument();
      await expect(canvas.getByText('Still too vague')).toBeInTheDocument();
      await expect(canvas.getAllByText('Fail')).toHaveLength(1);
    });

    await step('no Retry and no Approve Plan; the banner points at Rework Plan', async () => {
      await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Approve Plan' })).toBeNull();
      const banner = canvas.getByRole('alert');
      await expect(banner).toHaveTextContent(
        'The checklist did not pass after all review rounds. Use Rework Plan below to give the planner new direction.',
      );
      await expect(canvas.getByRole('button', { name: 'Rework Plan' })).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-series-014.S1] The inline metadata edit form opened: title, topic, episode count and Save
 * changes, all seeded from the stored series.
 */
export const EditMetadataOpen = meta.story({
  name: '[REQ-series-014.S1] Edit metadata open',
  parameters: { apiClient: replayClient(PROPOSED_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner opens the edit form', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }));
    });

    await step('the form is seeded from the stored series', async () => {
      await expect(canvas.getByLabelText('Series title')).toHaveValue('Hidden Balance Sheets');
      await expect(canvas.getByLabelText('Topic')).toHaveValue(
        'How off-balance-sheet leases distort leverage ratios',
      );
      await expect(canvas.getByLabelText('Episode count')).toHaveValue(3);
      await expect(canvas.getByRole('button', { name: 'Save changes' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Cancel edit' })).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-series-014.S1] The series custom fields card with a text input and a lines textarea
 * populated from the stored values.
 */
export const CustomFieldsPopulated = meta.story({
  name: '[REQ-series-014.S1] Custom fields populated',
  parameters: { apiClient: replayClient(APPROVED_SERIES) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('both series-level fields render with their saved values', async () => {
      await expect(await canvas.findByLabelText('Target audience')).toHaveValue('Retail investors');
      await expect(canvas.getByLabelText('Angle notes')).toHaveValue('Leases\nPensions');
      await expect(canvas.getByRole('button', { name: 'Save custom fields' })).toBeEnabled();
    });

    await step('editing a field keeps its new value', async () => {
      const audience = canvas.getByLabelText('Target audience');
      await userEvent.clear(audience);
      await userEvent.type(audience, 'Institutional investors');
      await expect(audience).toHaveValue('Institutional investors');
    });
  },
});

/**
 * [REQ-series-015.S11][REQ-series-015.S7] A failed series with every action shown; holding the
 * Retry call at the server disables every other action control and clicking sends nothing more.
 */
export const ActionPendingDisabled = meta.story({
  name: '[REQ-series-015.S7][REQ-series-015.S11] Action pending disabled',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsGet: async () => validChannel(),
        seriesGet: async () => FAILED_TASK_SERIES,
        // Retry stays pending: the whole action row is disabled while it is in flight.
        seriesRetryPlanTask: () => new Promise(() => {}),
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the failed series shows every action control', async () => {
      await expect(await canvas.findByText('Planning failed')).toBeInTheDocument();
      for (const name of ['Edit', 'Delete series', 'Generate Plan', 'Rework Plan', 'Retry']) {
        await expect(canvas.getByRole('button', { name })).toBeInTheDocument();
      }
    });

    await step('holding Retry pending disables every other action', async () => {
      await userEvent.type(canvas.getByLabelText('Rework notes'), 'Sharper angle');
      await userEvent.click(canvas.getByRole('button', { name: 'Retry' }));
      await expect(await canvas.findByRole('button', { name: 'Retry' })).toBeDisabled();
      for (const name of ['Edit', 'Delete series', 'Generate Plan', 'Rework Plan', 'Retry']) {
        await expect(canvas.getByRole('button', { name })).toBeDisabled();
      }
      await expect(canvas.getByRole('button', { name: 'Save custom fields' })).toBeDisabled();
    });
  },
});

/**
 * [REQ-series-015.S8] A confirmed action whose follow-up read fails: the toast says the action
 * succeeded but the refresh failed, and is not an error toast.
 */
export const RefreshFailedAfterActionToast = meta.story({
  name: '[REQ-series-015.S8] Refresh failed after action toast',
  parameters: {
    apiClient: () => {
      let approved = false;
      return createMockApiClient({
        channelsGet: async () => validChannel(),
        seriesGet: async () => {
          if (approved) throw new Error('Network down');
          return PROPOSED_SERIES;
        },
        seriesApprovePlan: async () => {
          approved = true;
          return { ok: true, runId: 'run_1' };
        },
      }).client;
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner approves and the follow-up read fails', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Approve Plan' }));
    });

    await step('the toast reports the success and the failed refresh, not an error', async () => {
      const toast = await canvas.findByText('Plan approved, but refresh failed: Network down');
      await expect(toast).toBeInTheDocument();
      const status = canvas.getByRole('status');
      await expect(status.querySelector('.toast--error')).toBeNull();
    });
  },
});

/**
 * [REQ-series-015.S16] A series action that returns an error after the server moved the series to
 * `Failed`: the page re-reads and shows the server state with Retry, plus the error toast.
 */
export const ActionConflictErrorToast = meta.story({
  name: '[REQ-series-015.S16] Action conflict error toast',
  parameters: {
    apiClient: () => {
      let movedToFailed = false;
      return createMockApiClient({
        channelsGet: async () => validChannel(),
        seriesGet: async ({ seriesId }) => {
          if (movedToFailed) {
            return {
              ...NONE_SERIES,
              id: seriesId,
              planStatus: 'failed',
              activeRunId: 'run_1',
              failedTask: 'series.plan.draft',
              failedError: 'Could not queue the job: redis down',
            };
          }
          return { ...NONE_SERIES, id: seriesId };
        },
        seriesStartPlan: async () => {
          movedToFailed = true;
          throw new Error('redis down');
        },
      }).client;
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner starts a plan the server refuses after commit', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Generate Plan' }));
    });

    await step('the error toast carries the server message', async () => {
      await expect(
        await canvas.findByText('Could not start plan: redis down'),
      ).toBeInTheDocument();
    });

    await step('the page re-reads and shows the server Failed state with Retry', async () => {
      await expect(await canvas.findByText('Planning failed')).toBeInTheDocument();
      await expect(canvas.getByText('series.plan.draft')).toBeInTheDocument();
      await expect(
        canvas.getByText('Could not queue the job: redis down', { exact: false }),
      ).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Retry' })).toBeEnabled();
      await expect(canvas.getByRole('heading', { level: 1 })).toHaveTextContent(
        'Hidden Balance Sheets',
      );
    });
  },
});

/**
 * [REQ-series-015.S4] Clicking Retry drops the steps of `run_1` and follows `run_2` only, subscribing to
 * the new run without `afterSeq`.
 *
 * The page first follows `run_1` (drafting); run 1 stored events end in `failed`, which the mount
 * driver commits with the failed series state so the page shows the failure banner. Retry then moves
 * the server to `run_2`, whose stored steps replay from seq 1, so only the steps of `run_2` are shown.
 */
const retryServer = storyServer(
  () =>
    createFakeSeriesServer(DRAFTING_SERIES, {
      run_1: [
        ev('run_1', 1, 'queued'),
        ev('run_1', 2, 'step', { node: 'series.plan.draft' }),
        ev('run_1', 3, 'failed', { error: 'Model timeout', failedTask: 'series.plan.draft' }),
      ],
      run_2: [
        ev('run_2', 1, 'queued'),
        ev('run_2', 2, 'step', { node: 'series.plan.measure' }),
      ],
    }),
  (server) => ({
    seriesRetryPlanTask: async () => {
      server.commit(
        'run_2',
        { type: 'queued' },
        { planStatus: 'drafting', activeRunId: 'run_2', failedTask: null, failedError: null },
      );
      return { ok: true, runId: 'run_2', failedTask: 'series.plan.draft' };
    },
  }),
);

export const RetrySwitchesToNewRun = meta.story({
  name: '[REQ-series-015.S4] Retry switches to new run',
  tags: ['no-visual'],
  parameters: retryServer.parameters,
  render: driven(retryServer, async (server) => {
    // run 1 terminal event lands with the state it leaves behind, after the page is mounted.
    server.commit(
      'run_1',
      { type: 'failed', error: 'Model timeout', failedTask: 'series.plan.draft' },
      {
        planStatus: 'failed',
        activeRunId: 'run_1',
        failedTask: 'series.plan.draft',
        failedError: 'Model timeout',
      },
    );
  }),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('run_1 is failed and Retry is offered', async () => {
      await expect(await canvas.findByText('Planning failed')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Retry' })).toBeEnabled();
    });

    await step('after Retry only run_2 steps are shown', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Retry' }));
      await expect(await canvas.findByText('series.plan.measure')).toBeInTheDocument();
      await waitFor(() => expect(canvas.queryByText('series.plan.draft')).toBeNull());
    });

    await step('the failure banner is gone and the new run is drafting', async () => {
      await expect(canvas.queryByText('Planning failed')).toBeNull();
      await expect(canvas.getByText('Planning in progress')).toBeInTheDocument();
    });
  },
});
