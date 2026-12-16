import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SeriesDetail } from '@aio/contract';
import { TID } from '../../../../shared/ui';
import { makeDefaultSeriesDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { PlannedEpisodesCard } from '../PlannedEpisodesCard';
import { SeriesChecklistCard } from '../SeriesChecklistCard';
import { SeriesPlanCard } from '../SeriesPlanCard';

function makeSeries(): SeriesDetail {
  return makeDefaultSeriesDetail({
    id: 'ser_1',
    channelId: 'ch_1',
    title: 'Quarterly Filings',
    topic: '10-K disclosures',
    episodeCount: 2,
    planStatus: 'approved',
    plan: {
      premise: 'Read the footnotes first.',
      promise: 'Every claim cites a filing.',
      episodes: [
        {
          order: 1,
          title: 'Operating lease footnotes',
          question: 'How do operating lease liabilities hide in footnote 9 across retailers?',
          pitch: 'Walk through the lease schedule line by line.',
          demand: 'High',
          surprise: 'Off-balance debt',
          cost: 'Low',
        },
      ],
    },
    reviewRun: {
      passed: true,
      rounds: [
        {
          round: 1,
          allPassed: true,
          checks: [
            {
              criterion: 'Every episode cites primary filing sections',
              passed: true,
              note: 'Verified footnote 9 and cash flow statement references.',
            },
          ],
        },
      ],
    },
    episodes: [
      {
        id: 'ep_1',
        seriesId: 'ser_1',
        channelId: 'ch_1',
        order: 1,
        title: 'Operating lease footnotes',
        question: 'How do operating lease liabilities hide in footnote 9 across retailers?',
        pitch: 'Walk through the lease schedule line by line.',
        demand: 'High',
        surprise: 'Off-balance debt',
        cost: 'Low',
        status: 'planned',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  });
}

describe('ExpandableRow inside-press keeps disclosure open (RULE-inside-press-keeps-open)', () => {
  it('keeps an expanded checklist row open when clicking its opened criterion or note text, and closes via caret or Enter/Escape', async () => {
    const user = userEvent.setup();
    const series = makeSeries();

    renderWithProviders(
      <SeriesChecklistCard series={series} expanded={false} onToggleExpanded={() => {}} />,
    );

    const row = screen.getByTestId(TID.checklistRow);
    const toggle = within(row).getByTestId(TID.rowToggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // Clicking opened text inside the row must keep it open.
    await user.click(within(row).getByText('Every episode cites primary filing sections'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(
      within(row).getByText('Verified footnote 9 and cash flow statement references.'),
    );
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // Clicking the caret collapses it.
    await user.click(within(row).getByTestId(TID.rowCaret));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Keyboard Enter opens and Escape collapses.
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps an expanded proposed-idea row open when clicking its opened title or question text', async () => {
    const user = userEvent.setup();
    const series: SeriesDetail = { ...makeSeries(), planStatus: 'proposed', episodes: [] };

    renderWithProviders(<SeriesPlanCard series={series} slateExpanded onToggleSlate={() => {}} />);

    const row = screen.getByTestId(TID.proposedIdeaRow);
    const toggle = within(row).getByTestId(TID.rowToggle);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(row).getByText('Operating lease footnotes'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(
      within(row).getByText(
        'How do operating lease liabilities hide in footnote 9 across retailers?',
      ),
    );
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(row).getByTestId(TID.rowCaret));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps an expanded planned-episode row open when clicking its opened title, question, or pitch detail', async () => {
    const user = userEvent.setup();
    const series = makeSeries();

    renderWithProviders(<PlannedEpisodesCard series={series} />);

    const toggle = screen.getByTestId(TID.episodeRow);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(toggle).getByText('Operating lease footnotes'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(
      within(toggle).getByText(
        'How do operating lease liabilities hide in footnote 9 across retailers?',
      ),
    );
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByText('Walk through the lease schedule line by line.'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(toggle).getByTestId(TID.rowCaret));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
