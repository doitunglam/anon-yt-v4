import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  createMockApiClient,
  makeDefaultSeriesDetail,
  makeDefaultSeriesSummary,
} from '../../../../test/mock-api';
import { TID } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { SeriesListPage } from './SeriesListPage';

const row = (
  id: string,
  planStatus: 'none' | 'drafting' | 'proposed' | 'approved' | 'failed' = 'none',
) => makeDefaultSeriesSummary({ id, channelId: 'ch_1', title: `Series ${id}`, planStatus });

function mount(options: Parameters<typeof createMockApiClient>[0] = {}) {
  const api = createMockApiClient(options);
  const onSelectSeries = vi.fn();
  renderWithProviders(<SeriesListPage channelId="ch_1" onSelectSeries={onSelectSeries} />, {
    client: api.client,
  });
  return { ...api, onSelectSeries };
}

async function openDialog() {
  // The header's button; the empty state and the grid's last card repeat the action.
  await userEvent.click((await screen.findAllByRole('button', { name: 'New series' }))[0]!);
  return screen.findByRole('dialog', { name: 'New series' });
}

describe('Series list page', () => {
  it('[REQ-series-ui-001.S1] distinguishes loading and empty states', async () => {
    const pending = mount({ seriesList: () => new Promise(() => {}) });
    expect(await screen.findByText('Loading series…')).toBeInTheDocument();
    expect(screen.queryByText('No series yet')).not.toBeInTheDocument();
    expect(pending.spies.seriesList).toHaveBeenCalledWith({ channelId: 'ch_1' });
  });

  it('[REQ-series-ui-001.S1] displays the empty list and its create action', async () => {
    mount({ seriesList: async () => [] });
    expect(await screen.findByText('No series yet', { exact: true })).toBeInTheDocument();
    // The header's action and the empty state's own, as on the Channels page.
    expect(screen.getAllByRole('button', { name: 'New series' })).toHaveLength(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-001.S1] displays a load error rather than an empty state', async () => {
    mount({
      seriesList: async () => {
        throw new Error('Unavailable');
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load series');
    expect(screen.queryByText('No series yet')).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-001.S1] shows every series as a card and ends the grid with a New series card', async () => {
    const user = userEvent.setup();
    mount({ seriesList: async () => [row('1'), row('2'), row('3'), row('4')] });
    expect(await screen.findByRole('link', { name: /Series 1/ })).toHaveAttribute(
      'href',
      '/channels/ch_1/series/1',
    );
    expect(screen.getAllByTestId(TID.seriesRow)).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'New series' }).at(-1)!);
    expect(await screen.findByRole('dialog', { name: 'New series' })).toBeInTheDocument();
  });

  it('[REQ-series-ui-010.S3] the rows are present and offer no actions menu, reorder grip or review switch', async () => {
    mount({ seriesList: async () => [row('1'), row('2'), row('3')] });
    await screen.findByRole('link', { name: /Series 1/ });

    // The rows exist first, so the absence checks below cannot pass on an empty page.
    const rows = screen.getAllByTestId(TID.seriesRow);
    expect(rows).toHaveLength(3);
    for (const listRow of rows) {
      expect(within(listRow).queryByRole('button')).not.toBeInTheDocument();
      expect(within(listRow).queryByRole('menuitem')).not.toBeInTheDocument();
      expect(within(listRow).queryByRole('switch')).not.toBeInTheDocument();
      expect(listRow.querySelector('svg[aria-label^="Reorder "]')).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /^Reorder / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Move (up|down)/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-003.S1] labels each plan status including No plan', async () => {
    mount({
      seriesList: async () => [
        row('1', 'none'),
        row('2', 'drafting'),
        row('3', 'proposed'),
        row('4', 'approved'),
        row('5', 'failed'),
      ],
    });
    expect(await screen.findByText('No plan')).toBeInTheDocument();
    expect(screen.queryByText('None', { exact: true })).not.toBeInTheDocument();
    for (const label of ['Drafting', 'Proposed', 'Approved', 'Failed'])
      expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('[REQ-series-013.S1] [REQ-series-ui-001.S2] creates once, closes the dialog and navigates with a page toast', async () => {
    let resolveCreate!: (value: ReturnType<typeof makeDefaultSeriesDetail>) => void;
    const api = mount({
      seriesList: async () => [],
      seriesCreate: () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    });
    const dialog = await openDialog();
    const user = userEvent.setup();
    await user.type(within(dialog).getByLabelText(/Series title/i), 'New title');
    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));
    expect(api.spies.seriesCreate).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('button', { name: /Creat/ })).toBeDisabled();
    resolveCreate(makeDefaultSeriesDetail({ id: 'new', channelId: 'ch_1', title: 'New title' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New series' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Series created')).toBeInTheDocument();
    expect(api.onSelectSeries).toHaveBeenCalledWith('new');
  });

  it('[REQ-series-013.S2] [REQ-series-ui-001.S6] keeps a dirty draft through close cancellation and refusal', async () => {
    const api = mount({
      seriesList: async () => [row('1')],
      seriesCreate: async () => {
        throw new Error('Title already exists');
      },
    });
    const dialog = await openDialog();
    const user = userEvent.setup();
    const title = within(dialog).getByLabelText(/Series title/i);
    await user.type(title, 'Duplicate');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(title).toHaveValue('Duplicate');
    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));
    expect(await screen.findByText(/Title already exists/)).toBeInTheDocument();
    expect(title).toHaveValue('Duplicate');
    expect(api.spies.seriesCreate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /Duplicate/ })).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-001.S2] validates a blank title before sending a create request', async () => {
    const api = mount({ seriesList: async () => [] });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create series' }));
    expect(within(dialog).getByLabelText(/Series title/i)).toBeInvalid();
    expect(api.spies.seriesCreate).not.toHaveBeenCalled();
  });
});

describe('Series list New series defaults', () => {
  it.each([
    ['the stored count', async () => ({ language: 'French', episodesPerSeries: 8 }), '8'],
    [
      '5 when the settings cannot be loaded',
      async () => {
        throw new Error('offline');
      },
      '5',
    ],
  ])('opens the New series window with %s', async (_name, newItemDefaultsGet, count) => {
    const user = userEvent.setup();
    mount({ seriesList: async () => [], newItemDefaultsGet });

    await user.click((await screen.findAllByRole('button', { name: /New series/ }))[0]!);

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Episode count' })).toHaveValue(count),
    );
  });
});
