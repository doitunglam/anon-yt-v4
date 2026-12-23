import type { EpisodeStatus, PlannedEpisode, SeriesDetail } from '@aio/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import {
  STRESS_EPISODE_TITLE,
  STRESS_PITCH,
  STRESS_QUESTION,
} from '../../../../test/video-fixtures';
import { SeriesDetailPage } from '../../page/SeriesDetailPage';
import { PlannedEpisodesCard } from './PlannedEpisodesCard';

const NOW = '2026-12-01T10:00:00.000Z';

function makeEpisode(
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
  makeEpisode({ id: 'ep_1', order: 1, title: 'The Lease Illusion', status: 'planned' }),
  makeEpisode({
    id: 'ep_2',
    order: 2,
    title: 'Pension Time Bombs',
    status: 'waiting',
    linePosition: 2,
  }),
  makeEpisode({ id: 'ep_3', order: 3, title: 'Off-Balance-Sheet Magic', status: 'producing' }),
  makeEpisode({ id: 'ep_4', order: 4, title: 'Repo Run', status: 'held' }),
  makeEpisode({ id: 'ep_5', order: 5, title: 'Shadow Banking', status: 'failed' }),
  makeEpisode({ id: 'ep_6', order: 6, title: 'The Quiet Bailout', status: 'cancelled' }),
  makeEpisode({ id: 'ep_7', order: 7, title: 'Leverage Redux', status: 'done' }),
];

const MIXED_SERIES: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  planStatus: 'approved',
  activeRunId: null,
  episodes: MIXED_EPISODES,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PlannedEpisodesCard', () => {
  it('[REQ-video-ui-002.S1] renders truthful dot-form statuses, queue position, title links, default Produce gating, and zero nested interactive elements', () => {
    const onProduce = vi.fn();
    renderWithProviders(
      <PlannedEpisodesCard series={MIXED_SERIES} onProduceEpisode={onProduce} />,
    );

    const rows = screen.getAllByTestId(TID.episodeRow);
    expect(rows).toHaveLength(7);

    const expectedLabels = [
      'Planned',
      'Waiting · 2nd in line',
      'Producing',
      'Waiting for review',
      'Failed',
      'Cancelled',
      'Done',
    ];

    rows.forEach((row, index) => {
      const episode = MIXED_EPISODES[index]!;
      expect(within(row).getByTestId(TID.episodePill)).toHaveTextContent(expectedLabels[index]!);

      const link = within(row).getByRole(UI.episodeRowLink(episode.title).role, {
        name: UI.episodeRowLink(episode.title).name,
      });
      expect(link).toHaveAttribute('href', `/episodes/${episode.id}`);

      // Zero nested interactive elements (`nested-interactive`) and zero row overflow menus.
      expect(row.querySelectorAll('button a, button button, a button, a a')).toHaveLength(0);
      expect(within(row).queryByRole('button', { name: /more|actions|menu/i })).toBeNull();
    });

    const produceRows = MIXED_EPISODES.filter((_, index) => {
      const btn = within(rows[index]!).queryByRole(UI.produceEpisodeRow.role, {
        name: UI.produceEpisodeRow.name,
      });
      if (btn) {
        expect(btn).toHaveAttribute('data-variant', 'light');
      }
      return btn !== null;
    }).map((ep) => ep.id);

    expect(produceRows).toEqual(['ep_1', 'ep_6']);
  });

  it('[REQ-video-ui-002.S1] formats Waiting without linePosition and 11th ordinal cleanly', () => {
    const series = makeDefaultSeriesDetail({
      id: 'ser_1',
      channelId: 'ch_1',
      planStatus: 'approved',
      episodes: [
        makeEpisode({ id: 'ep_w1', order: 1, title: 'Null Line', status: 'waiting', linePosition: null }),
        makeEpisode({ id: 'ep_w2', order: 2, title: 'Eleventh Line', status: 'waiting', linePosition: 11 }),
      ],
    });
    renderWithProviders(<PlannedEpisodesCard series={series} onProduceEpisode={vi.fn()} />);

    const pills = screen.getAllByTestId(TID.episodePill);
    expect(pills[0]).toHaveTextContent('Waiting');
    expect(pills[1]).toHaveTextContent('Waiting · 11th in line');
  });

  it('[REQ-video-ui-002.S2] locks double-click while pending, toasts, and refreshes series on CONFLICT', async () => {
    const user = userEvent.setup();
    let releaseProduce!: () => void;
    const produceGate = new Promise<void>((resolve) => {
      releaseProduce = resolve;
    });
    let conflict = false;
    let currentSeries = MIXED_SERIES;

    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => currentSeries,
    });
    const produceMock = vi.fn(async () => {
      if (conflict) {
        currentSeries = {
          ...MIXED_SERIES,
          episodes: MIXED_EPISODES.map((ep) =>
            ep.id === 'ep_6' ? { ...ep, status: 'producing' as const } : ep,
          ),
        };
        throw Object.assign(new Error('Episode is already producing'), { code: 'CONFLICT' });
      }
      await produceGate;
      currentSeries = {
        ...MIXED_SERIES,
        episodes: MIXED_EPISODES.map((ep) =>
          ep.id === 'ep_1' ? { ...ep, status: 'waiting' as const, linePosition: 1 } : ep,
        ),
      };
      return { runId: 'run_ep_1' };
    });

    const apiClient = {
      ...client,
      episodes: { produce: produceMock },
    } as unknown as ApiClient;

    renderWithProviders(<SeriesDetailPage channelId="ch_1" seriesId="ser_1" />, {
      client: apiClient,
    });

    const rows = await screen.findAllByTestId(TID.episodeRow);
    const firstProduce = within(rows[0]!).getByRole(UI.produceEpisodeRow.role, {
      name: UI.produceEpisodeRow.name,
    });
    await user.click(firstProduce);
    await user.click(firstProduce);

    expect(produceMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Producing episode…')).toBeInTheDocument();
    expect(firstProduce).toBeDisabled();

    releaseProduce();
    expect(await screen.findByText('Episode queued')).toBeInTheDocument();

    conflict = true;
    const cancelledRow = (await screen.findAllByTestId(TID.episodeRow))[5]!;
    await user.click(
      within(cancelledRow).getByRole(UI.produceEpisodeRow.role, {
        name: UI.produceEpisodeRow.name,
      }),
    );

    expect(
      await screen.findByText('Could not produce episode: Episode is already producing'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(screen.getAllByTestId(TID.episodeRow)[5]!).getByTestId(TID.episodePill)).toHaveTextContent(
        'Producing',
      ),
    );
  });

  it('[REQ-video-ui-002.S3] expands sibling pitch disclosure with stress titles and unbroken URLs', async () => {
    const user = userEvent.setup();
    const stressSeries = makeDefaultSeriesDetail({
      id: 'ser_stress',
      channelId: 'ch_1',
      planStatus: 'approved',
      episodes: [
        makeEpisode({
          id: 'ep_stress',
          order: 1,
          title: STRESS_EPISODE_TITLE,
          question: STRESS_QUESTION,
          pitch: STRESS_PITCH,
          status: 'planned',
        }),
      ],
    });

    renderWithProviders(<PlannedEpisodesCard series={stressSeries} onProduceEpisode={vi.fn()} />);

    const row = screen.getByTestId(TID.episodeRow);
    const toggle = within(row).getByTestId(TID.rowToggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(STRESS_PITCH)).toBeInTheDocument();
  });
});

describe('PlannedEpisodesCard shared episode status vocabulary', () => {
  it('[REQ-video-ui-002.S1] every episode status reads the one P4-R2 pill word the episode page shows, scripting included', () => {
    // The literal vocabulary of P4-R2 / REQ-video-ui-003 M2: the series card and the episode page
    // must read the same word for the same status, so a `scripting` episode never reads `Planned`.
    const expected: Record<EpisodeStatus, string> = {
      planned: 'Planned',
      scripting: 'Scripting',
      waiting: 'Waiting',
      producing: 'Producing',
      held: 'Waiting for review',
      failed: 'Failed',
      cancelled: 'Cancelled',
      done: 'Done',
    };
    const statuses = Object.keys(expected) as EpisodeStatus[];
    const series = makeDefaultSeriesDetail({
      id: 'ser_vocab',
      channelId: 'ch_1',
      planStatus: 'approved',
      episodes: statuses.map((status, index) =>
        makeEpisode({ id: `ep_${status}`, order: index + 1, title: `Episode ${status}`, status }),
      ),
    });

    renderWithProviders(<PlannedEpisodesCard series={series} onProduceEpisode={vi.fn()} />);

    const rows = screen.getAllByTestId(TID.episodeRow);
    expect(rows).toHaveLength(statuses.length);
    statuses.forEach((status, index) => {
      expect(within(rows[index]!).getByTestId(TID.episodePill)).toHaveTextContent(
        expected[status],
      );
    });
  });
});
