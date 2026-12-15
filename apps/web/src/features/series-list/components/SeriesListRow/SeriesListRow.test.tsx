import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TID } from '../../../../shared/ui';
import { makeDefaultSeriesSummary } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { SeriesListRow } from './SeriesListRow';

const row = (overrides: Parameters<typeof makeDefaultSeriesSummary>[0] = {}) =>
  makeDefaultSeriesSummary({ channelId: 'ch_1', ...overrides });

describe('Series list row', () => {
  it('[REQ-series-ui-001.S1] links the title to its detail and reads its planned status', async () => {
    renderWithProviders(
      <SeriesListRow series={row({ id: 'ser_1', title: 'Hidden Balance Sheets' })} />,
    );
    const link = screen.getByRole('link', { name: /Hidden Balance Sheets/ });
    expect(link).toHaveAttribute('href', '/channels/ch_1/series/ser_1');
    expect(screen.getByText('No plan')).toBeInTheDocument();
  });

  it('[REQ-series-ui-008.S1] renders the status as a dot pill, never an icon-only or text chip', () => {
    renderWithProviders(
      <SeriesListRow series={row({ planStatus: 'drafting', title: 'Drafting series' })} />,
    );
    const pill = screen.getByTestId('entity-status-badge');
    expect(pill).toHaveAttribute('data-status', 'drafting');
    expect(pill).toHaveTextContent('Drafting');
    // The dot is the one mark a status pill adds and it is decorative; the word carries the status.
    expect(pill.querySelector('[data-status-dot="drafting"]')).not.toBeNull();
  });

  it('[REQ-series-ui-008.S2] keeps one ellipsized title line and one shared row grid', () => {
    const { container } = renderWithProviders(
      <>
        <SeriesListRow series={row({ id: 'a', title: 'A short title' })} />
        <SeriesListRow
          series={row({ id: 'b', title: 'A very long series title '.repeat(12).trim() })}
        />
      </>,
    );
    const titles = screen.getAllByRole('link');
    expect(titles).toHaveLength(2);
    for (const title of titles) {
      // The title is the row's own ellipsis line: the single text node stays one element, so no
      // markup wraps it into a second line (RULE-row-rhythm; the measured check is `expectRowRhythm`).
      expect(title.textContent).not.toMatch(/\n/);
      expect(title.className).toContain('_title_');
    }
    // Both rows carry the same class (one CSS grid template), so their columns share the same edges.
    const rows = container.querySelectorAll(`[data-testid="${TID.seriesRow}"]`);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.className).toBe(rows[1]!.className);
  });

  it('[REQ-series-ui-008.S3] opens the series through the page callback instead of a full reload', async () => {
    const user = userEvent.setup();
    const onSelectSeries = vi.fn();
    renderWithProviders(
      <SeriesListRow
        series={row({ id: 'ser_9', title: 'Pick me' })}
        onSelectSeries={onSelectSeries}
      />,
    );
    await user.click(screen.getByRole('link', { name: 'Pick me' }));
    expect(onSelectSeries).toHaveBeenCalledWith('ser_9');
  });
});
