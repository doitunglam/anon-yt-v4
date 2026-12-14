import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, makeDefaultSeriesDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { SeriesListPage } from './SeriesListPage';

/**
 * The list's action feedback beyond the locked page test: what the owner reads after a create
 * settles (P2-R5 creation dialog, REQ-series-ui-009.S2) and that a refused create keeps the dialog
 * with the specific reason (REQ-series-013 N1).
 */
function mount(overrides: Parameters<typeof createMockApiClient>[0] = {}) {
  const api = createMockApiClient(overrides);
  renderWithProviders(<SeriesListPage channelId="ch_1" />, { client: api.client });
  return api;
}

const toastRegion = () => screen.getByRole('status');

describe('Series list action feedback', () => {
  it('[REQ-series-ui-010.S6] a create is a creation dialog: it closes, toasts and opens the series', async () => {
    const user = userEvent.setup();
    const onSelectSeries = vi.fn();
    const api = createMockApiClient({
      seriesList: async () => [],
      seriesCreate: async () => makeDefaultSeriesDetail({ id: 'created', channelId: 'ch_1' }),
    });
    renderWithProviders(<SeriesListPage channelId="ch_1" onSelectSeries={onSelectSeries} />, {
      client: api.client,
    });
    await user.click(await screen.findByRole('button', { name: 'New series' }));
    const dialog = await screen.findByRole('dialog', { name: 'New series' });
    await user.type(within(dialog).getByLabelText(/Series title/i), 'Hidden Balance Sheets');
    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));

    // The dialog closes by itself and the page hands the created series to its caller to open.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New series' })).toBeNull());
    expect(onSelectSeries).toHaveBeenCalledWith('created');
  });

  it('[REQ-series-ui-009.S2] a created series settles to the concise success copy without counts', async () => {
    const user = userEvent.setup();
    const api = mount({
      seriesList: async () => [],
      seriesCreate: async () => makeDefaultSeriesDetail({ id: 'new', channelId: 'ch_1' }),
    });
    await user.click(await screen.findByRole('button', { name: 'New series' }));
    const dialog = await screen.findByRole('dialog', { name: 'New series' });
    await user.type(within(dialog).getByLabelText(/Series title/i), 'Hidden Balance Sheets');
    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));

    await waitFor(() => expect(toastRegion()).toHaveTextContent('Series created'));
    // One concise `<Thing> created` sentence: no `1 series` or episode tally the owner did not ask
    // for. The toast's own text nodes are read, so a style tag inside the region cannot confuse it.
    const text = within(toastRegion())
      .getAllByText(/./)
      .map((node) => node.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ');
    expect(text).toBe('Series created');
    expect(text).not.toMatch(/\d/);
    expect(api.spies.seriesCreate).toHaveBeenCalledTimes(1);
  });

  it('[REQ-series-013.S2] a refused create keeps the dialog and states the server reason', async () => {
    const user = userEvent.setup();
    mount({
      seriesList: async () => [],
      seriesCreate: async () => {
        throw new Error('A series with this title already exists');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'New series' }));
    const dialog = await screen.findByRole('dialog', { name: 'New series' });
    await user.type(within(dialog).getByLabelText(/Series title/i), 'Duplicate');
    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));

    expect(await screen.findByText('A series with this title already exists')).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Series title/i)).toHaveValue('Duplicate');
  });
});
