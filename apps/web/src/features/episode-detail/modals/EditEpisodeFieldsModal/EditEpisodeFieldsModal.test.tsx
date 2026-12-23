import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { episodeField } from '../../../../test/video-fixtures';
import { EditEpisodeFieldsModal } from './EditEpisodeFieldsModal';

describe('EditEpisodeFieldsModal (RULE-inside-press-keeps-open)', () => {
  it('[RULE-inside-press-keeps-open] keeps field InfoTip open on inside press and closes only the popover on outside click or Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <EditEpisodeFieldsModal
        opened
        fields={[
          episodeField('hook_angle', 'Hook Angle', {
            instruction: 'Opening visual thesis for this episode.',
          }),
        ]}
        values={{ hook_angle: 'Debt clock' }}
        focusKey={null}
        writePending={false}
        onSave={vi.fn(async () => ({ saved: true }))}
        onClose={onClose}
      />,
    );

    const dialog = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    const infoBtn = within(dialog).getByRole(UI.profileFieldInfoButton('Hook Angle').role, {
      name: UI.profileFieldInfoButton('Hook Angle').name,
    });
    await user.click(infoBtn);

    const popover = await screen.findByTestId(TID.infoTipPopover);
    await user.click(within(popover).getByText('Opening visual thesis for this episode.'));
    expect(screen.getByTestId(TID.infoTipPopover)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Clicking outside the popover inside the modal closes only the popover, never the modal.
    await user.click(within(dialog).getByText('Hook Angle'));
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    // Opening again and pressing Escape closes only the popover and returns focus to (i).
    await user.click(infoBtn);
    await screen.findByTestId(TID.infoTipPopover);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull());
    expect(infoBtn).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('disables spellcheck on non-prose fields while keeping it on prose fields', async () => {
    renderWithProviders(
      <EditEpisodeFieldsModal
        opened
        fields={[
          episodeField('hook_angle', 'Hook Angle'),
          episodeField('key_tickers', 'Key Tickers', { kind: 'lines' }),
        ]}
        values={{ hook_angle: 'Debt clock', key_tickers: ['NVDA'] }}
        focusKey={null}
        writePending={false}
        onSave={vi.fn(async () => ({ saved: true }))}
        onClose={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    expect(
      within(dialog).getByRole(UI.attributeValueInput('Key Tickers').role, {
        name: UI.attributeValueInput('Key Tickers').name,
      }),
    ).toHaveAttribute('spellcheck', 'false');
    expect(
      within(dialog).getByRole(UI.attributeValueInput('Hook Angle').role, {
        name: UI.attributeValueInput('Hook Angle').name,
      }),
    ).not.toHaveAttribute('spellcheck', 'false');
  });
});
