import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TID } from '../../../../shared/ui';
import { makeDefaultSeriesSummary } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { SeriesCard } from './SeriesCard';

const row = (overrides: Parameters<typeof makeDefaultSeriesSummary>[0] = {}) =>
  makeDefaultSeriesSummary({ channelId: 'ch_1', ...overrides });

describe('Series card', () => {
  it('[REQ-series-ui-001.S1] links the title to its detail and reads its planned status', async () => {
    renderWithProviders(
      <SeriesCard series={row({ id: 'ser_1', title: 'Hidden Balance Sheets' })} />,
    );
    const link = screen.getByRole('link', { name: /Hidden Balance Sheets/ });
    expect(link).toHaveAttribute('href', '/channels/ch_1/series/ser_1');
    expect(screen.getByText('No plan')).toBeInTheDocument();
  });

  it('[REQ-series-ui-008.S1] renders the status as a dot pill, never an icon-only or text chip', () => {
    renderWithProviders(
      <SeriesCard series={row({ planStatus: 'drafting', title: 'Drafting series' })} />,
    );
    const pill = screen.getByTestId('entity-status-badge');
    expect(pill).toHaveAttribute('data-status', 'drafting');
    expect(pill).toHaveTextContent('Drafting');
    // The dot is the one mark a status pill adds and it is decorative; the word carries the status.
    expect(pill.querySelector('[data-status-dot="drafting"]')).not.toBeNull();
  });

  it('[REQ-series-ui-001.S1] draws the avatar tile, the title and the topic like a channel card', () => {
    renderWithProviders(
      <SeriesCard series={row({ title: 'Hidden Balance Sheets', topic: 'Lease footnotes' })} />,
    );
    const card = screen.getByTestId(TID.seriesRow);
    expect(card.tagName).toBe('ARTICLE');
    expect(card).toHaveTextContent('HB');
    expect(card).toHaveTextContent('Lease footnotes');
  });

  it('[REQ-series-ui-008.S3] opens the series through the page callback instead of a full reload', async () => {
    const user = userEvent.setup();
    const onSelectSeries = vi.fn();
    renderWithProviders(
      <SeriesCard
        series={row({ id: 'ser_9', title: 'Pick me' })}
        onSelectSeries={onSelectSeries}
      />,
    );
    await user.click(screen.getByRole('link', { name: 'Pick me' }));
    expect(onSelectSeries).toHaveBeenCalledWith('ser_9');
  });
});
