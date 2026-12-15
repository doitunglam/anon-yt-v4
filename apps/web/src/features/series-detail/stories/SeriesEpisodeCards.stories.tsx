import type { PlannedEpisode, SeriesDetail } from '@aio/contract';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import type { ApiClient } from '../../../shared/api';
import { TID, UI } from '../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../test/mock-api';
import { SeriesDetailPage } from '../page/SeriesDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-video-018.S3: the Video episode cards of the series
 * page — every truthful status, the `/episodes/<id>` link, a **Produce** gated to `planned` and
 * `cancelled`, a produce held at the server, and a produce the server refuses after its state moved.
 *
 * `SeriesDetailPage.stories.tsx` (locked by the Series backfill) owns the Series plan stories; this
 * file owns the Video episode-card states for the same page, so one locked file never has to grow.
 */

const NOW = '2026-11-30T12:00:00.000Z';

/** One episode card in the state the series page must render truthfully. */
function card(
  overrides: Partial<PlannedEpisode> & Pick<PlannedEpisode, 'id' | 'order' | 'title'>,
): PlannedEpisode {
  return {
    seriesId: 'ser_1',
    channelId: 'ch_1',
    question: `Why does ${overrides.title} matter?`,
    pitch: `Walk through ${overrides.title}.`,
    demand: 'High',
    surprise: 'Hidden debt',
    cost: 'Low',
    status: 'planned',
    linePosition: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** Every status a Video episode card can show, in series order. */
const MIXED_EPISODES: PlannedEpisode[] = [
  card({ id: 'ep_1', order: 1, title: 'The Lease Illusion', status: 'planned' }),
  card({ id: 'ep_2', order: 2, title: 'Pension Time Bombs', status: 'waiting', linePosition: 2 }),
  card({ id: 'ep_3', order: 3, title: 'Off-Balance-Sheet Magic', status: 'producing' }),
  card({ id: 'ep_4', order: 4, title: 'Repo Run', status: 'held' }),
  card({ id: 'ep_5', order: 5, title: 'Shadow Banking', status: 'failed' }),
  card({ id: 'ep_6', order: 6, title: 'The Quiet Bailout', status: 'cancelled' }),
  card({ id: 'ep_7', order: 7, title: 'Leverage Redux', status: 'done' }),
];

/** The approved series the seven cards belong to. */
const MIXED_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  planStatus: 'approved',
  activeRunId: null,
  episodes: MIXED_EPISODES,
});

/** A client over one series, with the `episodes.produce` behaviour a story needs. */
function seriesClient(options: {
  series: () => SeriesDetail;
  produce?: (input: { episodeId: string }) => Promise<unknown>;
}): ApiClient {
  const { client } = createMockApiClient({
    channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () => options.series(),
  });
  // `src/test/mock-api.ts` is locked and knows nothing about Video: the episode call this page
  // makes is supplied here, from the story's own server.
  const withEpisodes = {
    ...client,
    episodes: {
      produce: (input: { episodeId: string }) =>
        options.produce
          ? options.produce(input)
          : Promise.resolve({ runId: `run_prod_${input.episodeId}` }),
    },
  };
  return withEpisodes as unknown as ApiClient;
}

const meta = preview.meta({
  title: 'Features/SeriesEpisodeCards',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
});

/**
 * [REQ-video-018.S3] Seven cards covering every status: each shows its truthful label and links to
 * `/episodes/<id>`, and **Produce** is offered only on `planned` and `cancelled`.
 */
export const EpisodesMixedProductionStates = meta.story({
  name: '[REQ-video-018.S3] Episodes in mixed production states',
  parameters: {
    apiClient: () => seriesClient({ series: () => MIXED_SERIES }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const list = () =>
      canvas
        .getByRole('heading', { name: UI.plannedEpisodesHeading.name })
        .closest('section')!
        .querySelectorAll('li');

    await step('all seven episode cards render in series order', async () => {
      await waitFor(() => expect(list()).toHaveLength(7));
      const titles = [...list()].map(
        (item) =>
          within(item as HTMLElement).getByTestId(TID.episodeRow).children[1]?.textContent ?? '',
      );
      await expect(titles).toEqual([
        'The Lease Illusion',
        'Pension Time Bombs',
        'Off-Balance-Sheet Magic',
        'Repo Run',
        'Shadow Banking',
        'The Quiet Bailout',
        'Leverage Redux',
      ]);
    });

    await step('every card links to its episode page', async () => {
      const hrefs = [...list()].map((item) => item.querySelector('a')!.getAttribute('href'));
      await expect(hrefs).toEqual([
        '/episodes/ep_1',
        '/episodes/ep_2',
        '/episodes/ep_3',
        '/episodes/ep_4',
        '/episodes/ep_5',
        '/episodes/ep_6',
        '/episodes/ep_7',
      ]);
    });

    await step('each status label is the truthful one', async () => {
      const labels = [...list()].map(
        (item) =>
          within(item as HTMLElement).getByTestId(TID.episodePill).textContent?.trim() ?? '',
      );
      await expect(labels).toEqual([
        'Planned',
        'Waiting · 2nd in line',
        'Producing',
        'Waiting for review',
        'Failed',
        'Cancelled',
        'Done',
      ]);
    });

    await step('N2: Produce is offered only on planned and cancelled cards', async () => {
      const withProduce = [...list()]
        .filter(
          (item) =>
            within(item as HTMLElement).queryByRole('button', { name: 'Produce' }) !== null,
        )
        .map(
          (item) =>
            within(item as HTMLElement).getByTestId(TID.episodeRow).children[1]?.textContent ?? '',
        );
      await expect(withProduce).toEqual(['The Lease Illusion', 'The Quiet Bailout']);
      await expect(
        within(list()[0] as HTMLElement).getByRole('button', { name: 'Produce' }),
      ).toBeEnabled();
      await expect(
        within(list()[5] as HTMLElement).getByRole('button', { name: 'Produce' }),
      ).toBeEnabled();
    });
  },
});

/**
 * [REQ-video-018.S3] A produce held at the server: the pending toast names the action and every
 * episode card's action button is disabled, so no second produce can be sent from any card.
 */
export const EpisodeProducePendingDisabled = meta.story({
  name: '[REQ-video-018.S3] Episode produce pending disabled',
  parameters: {
    apiClient: () =>
      seriesClient({
        series: () => MIXED_SERIES,
        // The produce stays in flight, so the pending state is deterministic.
        produce: () => new Promise(() => {}),
      }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const list = () =>
      canvas
        .getByRole('heading', { name: UI.plannedEpisodesHeading.name })
        .closest('section')!
        .querySelectorAll('li');

    await step('the owner clicks Produce on the planned card', async () => {
      await waitFor(() => expect(list()).toHaveLength(7));
      await userEvent.click(
        within(list()[0] as HTMLElement).getByRole('button', { name: 'Produce' }),
      );
    });

    await step('the pending toast is up and every card action is disabled', async () => {
      await expect(await canvas.findByText('Producing episode…')).toBeInTheDocument();
      const buttons = [...list()].flatMap((item) =>
        within(item as HTMLElement).queryAllByRole('button', { name: 'Produce' }),
      );
      await expect(buttons.length).toBeGreaterThanOrEqual(2);
      for (const button of buttons) await expect(button).toBeDisabled();
      await expect(
        within(list()[0] as HTMLElement).getByRole('button', { name: 'Produce' }),
      ).toBeDisabled();
    });
  },
});

/**
 * [REQ-video-018.S3] A produce the server refuses with `CONFLICT` because another tab already
 * queued the episode: the error toast carries the reason and the re-read shows the true state, so
 * the stale **Produce** is gone.
 */
export const EpisodeProduceConflictToast = meta.story({
  name: '[REQ-video-018.S3] Episode produce conflict toast',
  parameters: {
    apiClient: () => {
      let produced = false;
      return seriesClient({
        // After the refusal the server says `ep_1` is already `waiting`, like a second tab queued it.
        series: () =>
          produced
            ? {
                ...MIXED_SERIES,
                episodes: MIXED_EPISODES.map((episode) =>
                  episode.id === 'ep_1'
                    ? { ...episode, status: 'waiting' as const, linePosition: 1 }
                    : episode,
                ),
              }
            : MIXED_SERIES,
        produce: async () => {
          produced = true;
          throw new Error('CONFLICT: Episode is already waiting');
        },
      });
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const list = () =>
      canvas
        .getByRole('heading', { name: UI.plannedEpisodesHeading.name })
        .closest('section')!
        .querySelectorAll('li');

    await step('the refused produce shows the server reason', async () => {
      await waitFor(() => expect(list()).toHaveLength(7));
      await userEvent.click(
        within(list()[0] as HTMLElement).getByRole('button', { name: 'Produce' }),
      );
      await expect(
        await canvas.findByText('Could not produce episode: CONFLICT: Episode is already waiting'),
      ).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
    });

    await step('the re-read shows what the server says, not the stale Planned card', async () => {
      await waitFor(() => expect(list()[0]).toHaveTextContent('Waiting · 1st in line'));
      await expect(list()[0]).not.toHaveTextContent('Planned');
      await expect(
        within(list()[0] as HTMLElement).queryByRole('button', { name: 'Produce' }),
      ).toBeNull();
      await expect(
        within(list()[5] as HTMLElement).getByRole('button', { name: 'Produce' }),
      ).toBeEnabled();
    });
  },
});
