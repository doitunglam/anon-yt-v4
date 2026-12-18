import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { makeDefaultEpisodeDetail, makeDefaultEpisodeOutput } from '../../../../test/video-fixtures';
import { EpisodeStepsTimeline } from './EpisodeStepsTimeline';

const episode = makeDefaultEpisodeDetail({
  status: 'held',
  currentStep: 'script',
  steps: [
    {
      step: 'investigation',
      state: 'done',
      round: 1,
      outputs: [
        makeDefaultEpisodeOutput({
          id: 'out_fact',
          step: 'investigation',
          kind: 'document',
          name: 'Fact Sheet',
          approver: 'agent',
          status: 'approved',
          content: { summary: 'Primary Form 10-K debt reconciliation.' },
          checklist: ['Every figure cites a primary filing.'],
          reviewRun: {
            passed: true,
            rounds: [
              {
                round: 1,
                allPassed: true,
                checks: [{ criterion: 'Every figure cites a primary filing.', passed: true }],
              },
            ],
          },
        }),
      ],
    },
    { step: 'script', state: 'held', round: 1, outputs: [] },
    { step: 'material', state: 'waiting', round: 0, outputs: [] },
    { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
  ],
});

describe('EpisodeStepsTimeline (RULE-inside-press-keeps-open)', () => {
  it('[RULE-inside-press-keeps-open] keeps About steps popover and expanded output detail open on inside presses', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <EpisodeStepsTimeline
        episode={episode}
        writePending={false}
        onApprove={vi.fn()}
        onRework={vi.fn()}
      />,
    );

    const infoBtn = screen.getByRole(UI.episodeStepsInfoButton.role, {
      name: UI.episodeStepsInfoButton.name,
    });
    await user.click(infoBtn);
    const popover = await screen.findByTestId(TID.infoTipPopover);
    await user.click(within(popover).getByText(/Series plan is read-only/i));
    expect(screen.getByTestId(TID.infoTipPopover)).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull());
    expect(infoBtn).toHaveFocus();

    const row = screen.getByTestId(TID.episodeOutputRow);
    const toggle = within(row).getByTestId(TID.rowToggle);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(row).getByText('Every figure cites a primary filing.'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
