import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TID } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { makeDefaultEpisodeCut } from '../../../../test/video-fixtures';
import { EpisodeCutsCard } from './EpisodeCutsCard';

describe('EpisodeCutsCard (RULE-inside-press-keeps-open)', () => {
  it('[RULE-inside-press-keeps-open] keeps opened cut detail open when pressing inside detail or narration', async () => {
    const user = userEvent.setup();
    const cut = makeDefaultEpisodeCut({
      id: 'cut_inside',
      narration: 'Operating leases hide real debt off the headline balance sheet.',
      sceneNeed: {
        intent: 'Show the off-balance-sheet lease liability.',
        feel: 'measured',
        evidence: 'magnitude',
        materialKinds: ['figure'],
      },
    });

    renderWithProviders(<EpisodeCutsCard cuts={[cut]} />);

    const row = screen.getByTestId(TID.episodeCutRow);
    const toggle = within(row).getByTestId(TID.rowToggle);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(row).getByText('Show the off-balance-sheet lease liability.'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(within(row).getByText(cut.narration));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
