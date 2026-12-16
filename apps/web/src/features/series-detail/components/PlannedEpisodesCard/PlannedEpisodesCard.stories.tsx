import type { PlannedEpisode, SeriesDetail } from '@aio/contract';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import type { ApiClient } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import { expectStoryRowRhythm } from '../../../../test/story-row-rhythm';
import {
  STRESS_EPISODE_TITLE,
  STRESS_PITCH,
  STRESS_QUESTION,
} from '../../../../test/video-fixtures';
import { SeriesDetailPage } from '../../page/SeriesDetailPage';

const NOW = '2026-12-01T10:00:00.000Z';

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

const MIXED_EPISODES: PlannedEpisode[] = [
  card({ id: 'ep_1', order: 1, title: 'The Lease Illusion', status: 'planned' }),
  card({ id: 'ep_2', order: 2, title: 'Pension Time Bombs', status: 'waiting', linePosition: 2 }),
  card({ id: 'ep_3', order: 3, title: 'Off-Balance-Sheet Magic', status: 'producing' }),
  card({ id: 'ep_4', order: 4, title: 'Repo Run', status: 'held' }),
  card({ id: 'ep_5', order: 5, title: 'Shadow Banking', status: 'failed' }),
  card({ id: 'ep_6', order: 6, title: 'The Quiet Bailout', status: 'cancelled' }),
  card({ id: 'ep_7', order: 7, title: 'Leverage Redux', status: 'done' }),
];

const MIXED_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  planStatus: 'approved',
  activeRunId: null,
  episodes: MIXED_EPISODES,
});

const STRESS_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_stress',
  channelId: 'ch_1',
  planStatus: 'approved',
  activeRunId: null,
  episodes: [
    card({
      id: 'ep_s1',
      order: 1,
      title: STRESS_EPISODE_TITLE,
      question: STRESS_QUESTION,
      pitch: STRESS_PITCH,
      status: 'planned',
    }),
    card({
      id: 'ep_s2',
      order: 2,
      title: 'Short',
      question: 'Short question?',
      pitch: 'Short pitch.',
      status: 'waiting',
      linePosition: 11,
    }),
  ],
});

function seriesClient(options: {
  series: () => SeriesDetail;
  produce?: (input: { episodeId: string }) => Promise<unknown>;
}): ApiClient {
  const { client } = createMockApiClient({
    channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () => options.series(),
  });
  return {
    ...client,
    episodes: {
      produce: (input: { episodeId: string }) =>
        options.produce
          ? options.produce(input)
          : Promise.resolve({ runId: `run_prod_${input.episodeId}` }),
    },
  } as unknown as ApiClient;
}

const meta = preview.meta({
  title: 'Features/SeriesDetail/PlannedEpisodesCard',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
});

/**
 * [REQ-video-ui-002.S1] Seven flat rows covering every status: truthful dot-form pill,
 * `/episodes/$episodeId` title link, `Produce` (`variant="light"`) only on `planned`/`cancelled`.
 */
export const EpisodesMixedProductionStates = meta.story({
  name: '[REQ-video-ui-002.S1] Episodes in mixed production states',
  parameters: {
    apiClient: () => seriesClient({ series: () => MIXED_SERIES }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const rows = () => canvas.getAllByTestId(TID.episodeRow);

    await step('all seven episode rows render with title links in series order', async () => {
      await waitFor(() => expect(rows()).toHaveLength(7));
      for (const [index, episode] of MIXED_EPISODES.entries()) {
        const link = within(rows()[index]!).getByRole(UI.episodeRowLink(episode.title).role, {
          name: UI.episodeRowLink(episode.title).name,
        });
        await expect(link).toHaveAttribute('href', `/episodes/${episode.id}`);
      }
    });

    await step('each dot-form status pill uses the unified vocabulary', async () => {
      const labels = rows().map(
        (row) => within(row).getByTestId(TID.episodePill).textContent?.trim() ?? '',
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

    await step('Produce (variant=light) is offered only on planned and cancelled rows', async () => {
      const withProduce = rows()
        .filter((row) => {
          const btn = within(row).queryByRole(UI.produceEpisodeRow.role, {
            name: UI.produceEpisodeRow.name,
          });
          if (btn) expect(btn).toHaveAttribute('data-variant', 'light');
          return btn !== null;
        })
        .map((row) => within(row).getByRole('link').getAttribute('href'));
      await expect(withProduce).toEqual(['/episodes/ep_1', '/episodes/ep_6']);
    });
  },
});

/**
 * [REQ-video-ui-002.S2] Produce held at the server: pending toast and disabled Produce triggers.
 */
export const EpisodeProducePendingDisabled = meta.story({
  name: '[REQ-video-ui-002.S2] Episode produce pending disabled',
  tags: ['no-visual'],
  parameters: {
    apiClient: () =>
      seriesClient({
        series: () => MIXED_SERIES,
        produce: () => new Promise(() => {}),
      }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const rows = () => canvas.getAllByTestId(TID.episodeRow);

    await step('the owner clicks Produce on the planned row', async () => {
      await waitFor(() => expect(rows()).toHaveLength(7));
      await userEvent.click(
        within(rows()[0]!).getByRole(UI.produceEpisodeRow.role, {
          name: UI.produceEpisodeRow.name,
        }),
      );
    });

    await step('the pending toast is up and every Produce button is disabled', async () => {
      await expect(await canvas.findByText('Producing episode…')).toBeInTheDocument();
      const buttons = rows().flatMap((row) =>
        within(row).queryAllByRole(UI.produceEpisodeRow.role, {
          name: UI.produceEpisodeRow.name,
        }),
      );
      await expect(buttons.length).toBeGreaterThanOrEqual(2);
      for (const button of buttons) await expect(button).toBeDisabled();
    });
  },
});

/**
 * [REQ-video-ui-002.S2] Produce refused with CONFLICT: persistent error toast + re-read.
 */
export const EpisodeProduceConflictToast = meta.story({
  name: '[REQ-video-ui-002.S2] Episode produce conflict toast',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => {
      let produced = false;
      return seriesClient({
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
          throw Object.assign(new Error('Episode is already waiting'), { code: 'CONFLICT' });
        },
      });
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const rows = () => canvas.getAllByTestId(TID.episodeRow);

    await step('the refused produce shows the server reason', async () => {
      await waitFor(() => expect(rows()).toHaveLength(7));
      await userEvent.click(
        within(rows()[0]!).getByRole(UI.produceEpisodeRow.role, {
          name: UI.produceEpisodeRow.name,
        }),
      );
      await expect(
        await canvas.findByText('Could not produce episode: Episode is already waiting'),
      ).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
    });

    await step('the re-read updates to Waiting · 1st in line and removes Produce', async () => {
      await waitFor(() =>
        expect(within(rows()[0]!).getByTestId(TID.episodePill)).toHaveTextContent(
          'Waiting · 1st in line',
        ),
      );
      await expect(
        within(rows()[0]!).queryByRole(UI.produceEpisodeRow.role, {
          name: UI.produceEpisodeRow.name,
        }),
      ).toBeNull();
    });
  },
});

/**
 * [REQ-video-ui-002.S3] Stress titles, unbroken URLs, and equal row rhythm with sibling pitch toggle.
 */
export const StressEpisodeRows = meta.story({
  name: '[REQ-video-ui-002.S3] Stress episode rows and pitch disclosure',
  parameters: {
    apiClient: () => seriesClient({ series: () => STRESS_SERIES }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getAllByTestId(TID.episodeRow)).toHaveLength(2));
    const inline = window.innerWidth >= 992;
    // Below `md` the two lines follow each other within the resolved `xs` token (P4-R3).
    const probe = document.createElement('div');
    probe.style.paddingTop = 'var(--mantine-spacing-xs)';
    canvasElement.appendChild(probe);
    const xsToken = Number.parseFloat(getComputedStyle(probe).paddingTop);
    probe.remove();
    expectStoryRowRhythm(canvas.getAllByTestId(TID.episodeRow), {
      heights: inline,
      singleLine: inline,
      ...(inline ? {} : { lineGapMax: xsToken }),
    });

    const firstRow = canvas.getAllByTestId(TID.episodeRow)[0]!;
    const toggle = within(firstRow).getByTestId(TID.rowToggle);
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  },
});

/**
 * [REQ-video-018.S3] Series episode cards show line position and gate Produce to planned/cancelled.
 */
export const SeriesLinePositionAndProduceGating = meta.story({
  name: '[REQ-video-018.S3] Series episode cards show line position and gate Produce',
  parameters: {
    apiClient: () =>
      seriesClient({
        series: () =>
          makeDefaultSeriesDetail({
            id: 'ser_gating',
            channelId: 'ch_1',
            planStatus: 'approved',
            activeRunId: null,
            episodes: [
              card({ id: 'ep_1', order: 1, title: 'Episode One', status: 'planned' }),
              card({
                id: 'ep_2',
                order: 2,
                title: 'Episode Two',
                status: 'waiting',
                linePosition: 2,
              }),
              card({ id: 'ep_3', order: 3, title: 'Episode Three', status: 'producing' }),
            ],
          }),
      }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getAllByTestId(TID.episodeRow)).toHaveLength(3));
    const rows = canvas.getAllByTestId(TID.episodeRow);
    await expect(within(rows[0]!).getByTestId(TID.episodePill)).toHaveTextContent('Planned');
    await expect(
      within(rows[0]!).getByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name }),
    ).toBeVisible();
    await expect(within(rows[1]!).getByTestId(TID.episodePill)).toHaveTextContent(
      'Waiting · 2nd in line',
    );
    await expect(
      within(rows[1]!).queryByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name }),
    ).toBeNull();
    await expect(within(rows[2]!).getByTestId(TID.episodePill)).toHaveTextContent('Producing');
    await expect(
      within(rows[2]!).queryByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name }),
    ).toBeNull();

    // Shared left edges across mixed-status rows (Item 1: fixed column grid).
    const questionLefts = rows.map((row) =>
      Math.round(within(row).getByTestId(TID.episodeQuestion).getBoundingClientRect().left),
    );
    const pillLefts = rows.map((row) =>
      Math.round(within(row).getByTestId(TID.episodePillCell).getBoundingClientRect().left),
    );
    expect(Math.max(...questionLefts) - Math.min(...questionLefts)).toBeLessThanOrEqual(1);
    expect(Math.max(...pillLefts) - Math.min(...pillLefts)).toBeLessThanOrEqual(1);
  },
});

/**
 * [REQ-video-ui-002.S2] Conflict error toast visual state after Produce refusal.
 */
export const EpisodeProduceConflictVisual = meta.story({
  name: '[REQ-video-ui-002.S2] Episode produce conflict error toast visual',
  parameters: {
    apiClient: () =>
      seriesClient({
        series: () => MIXED_SERIES,
        produce: async () => {
          throw Object.assign(new Error('Episode is already waiting'), { code: 'CONFLICT' });
        },
      }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getAllByTestId(TID.episodeRow)).toHaveLength(7));
    const rows = canvas.getAllByTestId(TID.episodeRow);
    await userEvent.click(
      within(rows[0]!).getByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name }),
    );
    await expect(
      await canvas.findByText('Could not produce episode: Episode is already waiting'),
    ).toBeInTheDocument();
  },
});
