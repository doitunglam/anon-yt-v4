import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { SeriesDetail, SeriesSummary } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import {
  createMockApiClient,
  makeDefaultSeriesDetail,
  makeDefaultSeriesSummary,
} from '../../../../test/mock-api';
import { ChannelSeriesSection } from './ChannelSeriesSection';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-series-013: one story per section state, each with a
 * `play` interaction test that runs headless through the Storybook Vitest addon.
 *
 * The list stories read through a mock client whose `series.list` answers the state the story is
 * about (pending, failed, empty, populated). The interactive stories drive the create form against
 * a stateful list that stores what `series.create` returns, so a create really adds the row the
 * server's next list would return.
 */

/** The five plan statuses the list renders as badges, plus one failed-task tag. */
const MIXED_SERIES: SeriesSummary[] = [
  makeDefaultSeriesSummary({
    id: 'ser_none',
    title: 'Hidden Balance Sheets',
    topic: 'How off-balance-sheet leases distort leverage ratios',
    planStatus: 'none',
    episodeCount: 5,
    plannedEpisodeCount: 0,
  }),
  makeDefaultSeriesSummary({
    id: 'ser_drafting',
    title: 'Pension Time Bombs',
    topic: 'When pension deficits eat cash flow',
    planStatus: 'drafting',
    episodeCount: 4,
    plannedEpisodeCount: 0,
  }),
  makeDefaultSeriesSummary({
    id: 'ser_proposed',
    title: 'The Lease Illusion',
    topic: 'Why operating leases hide real debt',
    planStatus: 'proposed',
    episodeCount: 3,
    plannedEpisodeCount: 0,
  }),
  makeDefaultSeriesSummary({
    id: 'ser_approved',
    title: 'Cash-Flow Quality',
    topic: 'Reading operating cash flow like an analyst',
    planStatus: 'approved',
    episodeCount: 3,
    plannedEpisodeCount: 3,
  }),
  makeDefaultSeriesSummary({
    id: 'ser_failed',
    title: 'Auditor Red Flags',
    topic: 'What a qualified opinion really means',
    planStatus: 'failed',
    episodeCount: 4,
    plannedEpisodeCount: 0,
    failedTask: 'series.plan.review',
  }),
];

/** A detail row's list summary, the way the API derives it from the stored series. */
function summaryOf(detail: SeriesDetail): SeriesSummary {
  return makeDefaultSeriesSummary({
    id: detail.id,
    channelId: detail.channelId,
    title: detail.title,
    topic: detail.topic,
    episodeCount: detail.episodeCount,
    planStatus: detail.planStatus,
    plannedEpisodeCount: detail.episodes.length,
    activeRunId: detail.activeRunId,
    failedTask: detail.failedTask,
  });
}

interface ListServer {
  items: SeriesSummary[];
  spies: ReturnType<typeof createMockApiClient>['spies'];
}

/**
 * Builds a stateful list client for one story mount. `capture` receives the server so `play` can
 * assert on its spies; the list it serves grows with every accepted create. `refuseCreate` makes
 * `series.create` reject with that message and add nothing, the way a refused write behaves.
 */
function listServer(
  capture: (server: ListServer) => void,
  initial: SeriesSummary[] = [],
  refuseCreate?: string,
) {
  const items: SeriesSummary[] = [...initial];
  const { client, spies } = createMockApiClient({
    seriesList: async () => [...items],
    seriesCreate: async (input) => {
      if (refuseCreate !== undefined) throw new Error(refuseCreate);
      const created = makeDefaultSeriesDetail({
        id: `ser_new_${items.length + 1}`,
        channelId: input.channelId,
        title: input.title,
        topic: input.topic ?? '',
        episodeCount: input.episodeCount ?? 5,
        planStatus: 'none',
      });
      items.push(summaryOf(created));
      return created;
    },
  });
  const server: ListServer = { items, spies };
  capture(server);
  return client;
}

/**
 * A per-mount server holder: `parameters.apiClient` builds a fresh server every mount, and `play`
 * reads the spies and the rows of the mount that rendered the story. `drive` runs one mount driver
 * (the interaction that produces the story's state) and `settled` waits for it, so a `play`
 * function never races the driver that produced the state and the visual layer captures it.
 */
function mountServer(
  make: (capture: (server: ListServer) => void) => ReturnType<typeof createMockApiClient>['client'],
) {
  const holder: { current: ListServer | null; done: Promise<void> } = {
    current: null,
    done: Promise.resolve(),
  };
  return {
    parameters: {
      apiClient: () =>
        make((server) => {
          holder.current = server;
        }),
    },
    server: (): ListServer => {
      if (!holder.current) throw new Error('The story list server was not mounted.');
      return holder.current;
    },
    /** Runs the mount driver for this mount and remembers its completion. */
    drive: (run: (server: ListServer) => Promise<void>): void => {
      holder.done = run(holder.current!);
      void holder.done;
    },
    /** Settles after the mount driver finished bringing the story to its state. */
    settled: (): Promise<void> => holder.done,
  };
}

/**
 * Runs one mount driver before the browser paints, so the visual layer captures the state the
 * story is named after even when that state only exists because of an owner action.
 */
function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children}</>;
}

/** A `render` that mounts the section through one mount driver of the story's list server. */
function driven(
  server: ReturnType<typeof mountServer>,
  run: (server: ListServer) => Promise<void>,
) {
  return () => (
    <Mounted drive={() => server.drive(run)}>
      <ChannelSeriesSection channelId="ch_1" />
    </Mounted>
  );
}

const meta = preview.meta({
  title: 'Features/SeriesList',
  component: ChannelSeriesSection,
  args: { channelId: 'ch_1' },
});

/** [REQ-series-013.S1] The list query is still in flight: the section shows its loading copy. */
export const Loading = meta.story({
  name: '[REQ-series-013.S1] Loading',
  parameters: {
    apiClient: () =>
      createMockApiClient({ seriesList: () => new Promise<SeriesSummary[]>(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading series…')).toBeInTheDocument();
    await expect(
      canvas.queryByText('No series yet. Create one below to start planning episodes.'),
    ).toBeNull();
    await expect(canvas.getByRole('button', { name: 'Create series' })).toBeEnabled();
  },
});

/** [REQ-series-013.S1] No series yet: the empty copy points at the still-enabled create form. */
export const Empty = meta.story({
  name: '[REQ-series-013.S1] Empty',
  parameters: { apiClient: () => listServer(() => {}, []) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByText('No series yet. Create one below to start planning episodes.'),
    ).toBeInTheDocument();
    await expect(canvas.getByLabelText('Series title')).toHaveValue('');
    await expect(canvas.getByRole('button', { name: 'Create series' })).toBeEnabled();
    await expect(canvas.queryByRole('list')).toBeNull();
  },
});

/** [REQ-series-013.S1] The list query failed: the error alert replaces the list. */
export const LoadError = meta.story({
  name: '[REQ-series-013.S1] Load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({ seriesList: () => Promise.reject(new Error('API is unreachable')) })
        .client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const alert = await canvas.findByRole('alert');
    await expect(alert).toHaveTextContent('Could not load series.');
    await expect(canvas.queryByRole('list')).toBeNull();
  },
});

/** [REQ-series-013.S1] Every plan status renders its own badge, planned count and failed tag. */
export const PopulatedMixedStatuses = meta.story({
  name: '[REQ-series-013.S1] Populated mixed statuses',
  args: { onSelectSeries: fn() },
  parameters: { apiClient: () => listServer(() => {}, MIXED_SERIES) },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('every series renders with its own plan status badge', async () => {
      await expect(await canvas.findByText('Hidden Balance Sheets')).toBeInTheDocument();
      await expect(canvas.getByText('Pension Time Bombs')).toBeInTheDocument();
      await expect(canvas.getByText('The Lease Illusion')).toBeInTheDocument();
      await expect(canvas.getByText('Cash-Flow Quality')).toBeInTheDocument();
      await expect(canvas.getByText('Auditor Red Flags')).toBeInTheDocument();
      for (const label of ['None', 'Drafting', 'Proposed', 'Approved', 'Failed']) {
        await expect(canvas.getByText(label)).toBeInTheDocument();
      }
    });

    await step('the failed series carries its failed-task chip', async () => {
      await expect(canvas.getByText('Failed: series.plan.review')).toBeInTheDocument();
    });

    await step('each series shows its planned / target episode count', async () => {
      await expect(canvas.getByText('0 / 5 planned')).toBeInTheDocument();
      await expect(canvas.getAllByText('0 / 4 planned')).toHaveLength(2);
      await expect(canvas.getByText('0 / 3 planned')).toBeInTheDocument();
      await expect(canvas.getByText('3 / 3 planned')).toBeInTheDocument();
    });

    await step('clicking a title reports that series id', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Cash-Flow Quality' }));
      await expect(args.onSelectSeries).toHaveBeenCalledWith('ser_approved');
    });
  },
});

/**
 * [REQ-series-013.S1] A create held at the server: `Creating…` is disabled, a pending toast shows.
 *
 * Mount-driver story: the state only exists after the owner submits, so the driver fills the form
 * and submits before the first paint and the visual layer captures the held state.
 */
const createPendingServer = mountServer((capture) => {
  const items: SeriesSummary[] = [];
  const { client, spies } = createMockApiClient({
    seriesList: async () => [...items],
    seriesCreate: () => new Promise(() => {}),
  });
  capture({ items, spies });
  return client;
});

export const CreatePendingDisabled = meta.story({
  name: '[REQ-series-013.S1] Create pending disabled',
  parameters: createPendingServer.parameters,
  render: driven(createPendingServer, async () => {
    // `fireEvent` flushes synchronously, so the held state is on screen before the first paint.
    fireEvent.change(await screen.findByLabelText('Series title'), {
      target: { value: 'SEC Deep Dives' },
    });
    fireEvent.change(screen.getByLabelText('Topic'), {
      target: { value: 'Annual 10-K red flags' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create series' }));
    await screen.findByRole('button', { name: 'Creating…' });
  }),
  play: async ({ canvasElement, step }) => {
    await createPendingServer.settled();
    const canvas = within(canvasElement);

    await step(
      'the submit is held: Creating… is disabled and no Create series button remains',
      async () => {
        const pending = await canvas.findByRole('button', { name: 'Creating…' });
        await expect(pending).toBeDisabled();
        await expect(canvas.queryByRole('button', { name: 'Create series' })).toBeNull();
        await expect(createPendingServer.server().spies.seriesCreate).toHaveBeenCalledTimes(1);
      },
    );

    await step('the pending toast says the create is in flight and no row was added', async () => {
      const status = canvas.getByRole('status');
      await expect(within(status).getByText('Creating series…')).toBeInTheDocument();
      await expect(canvas.queryByRole('list')).toBeNull();
      await expect(createPendingServer.server().items).toHaveLength(0);
    });
  },
});

/**
 * [REQ-series-013.S1] An owner create succeeds: the toast settles to `Series created`, the form
 * clears and the new `None` row appears exactly once.
 *
 * Interaction-only (`no-visual`): its visual surface is the populated list plus a success toast,
 * already captured by `PopulatedMixedStatuses` and `Shared/ToastProvider`.
 */
const createSuccess = mountServer((capture) => listServer(capture));

export const CreateSuccess = meta.story({
  name: '[REQ-series-013.S1] Create success',
  tags: ['no-visual'],
  parameters: createSuccess.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner fills the form and submits', async () => {
      await userEvent.type(await canvas.findByLabelText('Series title'), 'SEC Deep Dives');
      await userEvent.type(canvas.getByLabelText('Topic'), 'Annual 10-K red flags');
      const count = canvas.getByLabelText('Episode count');
      await userEvent.clear(count);
      await userEvent.type(count, '5');
      await userEvent.click(canvas.getByRole('button', { name: 'Create series' }));
    });

    await step('a success toast confirms and the create reached the server once', async () => {
      await expect(await canvas.findByText('Series created')).toBeInTheDocument();
      const { spies } = createSuccess.server();
      await expect(spies.seriesCreate).toHaveBeenCalledTimes(1);
      await expect(spies.seriesCreate).toHaveBeenCalledWith({
        channelId: 'ch_1',
        title: 'SEC Deep Dives',
        topic: 'Annual 10-K red flags',
        episodeCount: 5,
      });
    });

    await step('the form clears and the new None row appears once', async () => {
      await expect(canvas.getByLabelText('Series title')).toHaveValue('');
      await expect(await canvas.findByText('SEC Deep Dives')).toBeInTheDocument();
      await expect(canvas.getAllByText('SEC Deep Dives')).toHaveLength(1);
      await expect(canvas.getByText('None')).toBeInTheDocument();
      await expect(canvas.getByText('0 / 5 planned')).toBeInTheDocument();
      await expect(createSuccess.server().items).toHaveLength(1);
    });
  },
});

/**
 * [REQ-series-013.S2] A create refused with `BAD_REQUEST`: the error toast that carries the
 * server's message stays, and the list still has no new series.
 *
 * Interaction-only (`no-visual`): its visual surface is the error toast, captured by
 * `Shared/ToastProvider`'s error story.
 */
const createError = mountServer((capture) => listServer(capture, [], 'Title is required'));

export const CreateErrorToast = meta.story({
  name: '[REQ-series-013.S2] Create error toast',
  tags: ['no-visual'],
  parameters: createError.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner submits a create the server refuses', async () => {
      await userEvent.type(await canvas.findByLabelText('Series title'), 'SEC Deep Dives');
      await userEvent.click(canvas.getByRole('button', { name: 'Create series' }));
    });

    await step('the error toast carries the server message and stays', async () => {
      const toast = await canvas.findByText('Could not create series: Title is required');
      await expect(toast).toBeInTheDocument();
      const status = canvas.getByRole('status');
      await expect(status.querySelector('.toast--error')).not.toBeNull();
    });

    await step('no series was added to the list', async () => {
      await expect(canvas.queryByRole('list')).toBeNull();
      await expect(
        canvas.getByText('No series yet. Create one below to start planning episodes.'),
      ).toBeInTheDocument();
      await waitFor(() => expect(createError.server().spies.seriesCreate).toHaveBeenCalledTimes(1));
    });
  },
});
