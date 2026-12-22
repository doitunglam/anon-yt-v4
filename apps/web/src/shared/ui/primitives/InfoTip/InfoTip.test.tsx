import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/render';
import { TID, UI } from '../../lib/test-ids';
import { InfoTip } from './InfoTip';

describe('InfoTip (D1/D7)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('[REQ-channel-027.S3] never opens on hover or focus, only on click/tap/Enter', async () => {
    vi.useFakeTimers();
    renderWithProviders(
      <InfoTip subject="Sponsor policy" description="Whether paid reads are allowed." />,
    );

    const trigger = screen.getByRole('button', { name: 'About Sponsor policy' });
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    fireEvent.focus(trigger);
    await act(async () => vi.advanceTimersByTimeAsync(400));

    expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByTestId(TID.infoTipPopover)).toHaveTextContent(
      'Whether paid reads are allowed.',
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('[REQ-channel-035.S1] drawer mode opens a Mantine Drawer on click and closes on Escape', async () => {
    renderWithProviders(
      <InfoTip
        mode="drawer"
        subject="these fields"
        description="Full legend and failure explanation."
      />,
    );

    const trigger = screen.getByRole('button', {
      name: UI.seriesEpisodeFieldsExplanationDrawer.name,
    });
    expect(
      screen.queryByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
        name: UI.seriesEpisodeFieldsExplanationDrawer.name,
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const drawer = await screen.findByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
      name: UI.seriesEpisodeFieldsExplanationDrawer.name,
    });
    expect(drawer).toHaveTextContent('Full legend and failure explanation.');
    expect(screen.getAllByTestId(TID.drawerOverlay)).toHaveLength(1);

    fireEvent.keyDown(drawer, { key: 'Escape' });
    expect(
      screen.queryByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
        name: UI.seriesEpisodeFieldsExplanationDrawer.name,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId(TID.drawerOverlay)).not.toBeInTheDocument();
  });

  it('[DR4] drawer close button renders an 18px icon matching EditorModal', () => {
    renderWithProviders(
      <InfoTip
        mode="drawer"
        subject="these fields"
        description="Full legend and failure explanation."
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: UI.seriesEpisodeFieldsExplanationDrawer.name }),
    );
    const closeBtn = screen.getByRole('button', { name: UI.closeExplanationButton.name });
    const icon = closeBtn.firstElementChild;
    expect(icon).not.toBeNull();
    expect(icon?.tagName.toLowerCase()).toBe('svg');
    expect(icon?.getAttribute('width')).toBe('18');
    expect(icon?.getAttribute('height')).toBe('18');
  });
});
