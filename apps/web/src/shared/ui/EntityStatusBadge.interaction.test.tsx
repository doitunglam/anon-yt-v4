import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';
import { EntityStatusBadge, type EntityStatus } from './EntityStatusBadge';
import { TID, UI } from './test-ids';

/** Checks whether `root` contains a decorative `aria-hidden="true"` dot element inside the pill. */
function hasStatusDotElement(root: HTMLElement): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    const el = node as HTMLElement;
    if (el.getAttribute('aria-hidden') === 'true') {
      return true;
    }
    node = walker.nextNode();
  }
  return false;
}

describe('EntityStatusBadge refusal popover focus/hover transitions', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('closes immediately on keyboard blur so fast Tab between badges never leaves two popovers open', () => {
    vi.useFakeTimers();

    renderWithProviders(
      <>
        <EntityStatusBadge status="setup" detail="First channel missing outputs" />
        <EntityStatusBadge status="setup" detail="Second channel missing outputs" />
      </>,
    );

    const [firstBadge, secondBadge] = screen.getAllByTestId(TID.entityStatusBadge);
    expect(firstBadge).toBeDefined();
    expect(secondBadge).toBeDefined();

    // Focus first badge -> popover opens immediately.
    fireEvent.focus(firstBadge!);
    expect(screen.getAllByTestId(TID.statusRefusalPopover)).toHaveLength(1);
    expect(screen.getByText('First channel missing outputs')).toBeInTheDocument();

    // Fast Tab moves focus from first badge to second badge with 0ms elapsed.
    fireEvent.blur(firstBadge!);
    fireEvent.focus(secondBadge!);

    // First popover must have closed immediately (no 150ms linger leaving two popovers open).
    const openPopovers = screen.getAllByTestId(TID.statusRefusalPopover);
    expect(openPopovers).toHaveLength(1);
    expect(screen.queryByText('First channel missing outputs')).not.toBeInTheDocument();
    expect(screen.getByText('Second channel missing outputs')).toBeInTheDocument();
  });

  it('keeps the 150ms close grace delay on mouse pointer leave so pointer can cross onto dropdown', () => {
    vi.useFakeTimers();

    renderWithProviders(<EntityStatusBadge status="setup" detail="No outputs" />);

    const badge = screen.getByTestId(TID.entityStatusBadge);

    fireEvent.pointerEnter(badge, { pointerType: 'mouse' });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByTestId(TID.statusRefusalPopover)).toBeInTheDocument();

    // Mouse leaves trigger: popover stays open during the 150ms grace window.
    fireEvent.pointerLeave(badge, { pointerType: 'mouse' });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByTestId(TID.statusRefusalPopover)).toBeInTheDocument();

    // After the remaining 50ms grace expires without entering dropdown, it closes.
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument();
  });
});

describe('REQ-channel-036 dot-form EntityStatusBadge and consequence tooltips', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { status: 'needs-you' as EntityStatus, label: 'Needs you', detail: null },
    { status: 'producing' as EntityStatus, label: 'Producing', detail: null },
    { status: 'ready' as EntityStatus, label: 'Ready', detail: null },
    { status: 'setup' as EntityStatus, label: 'Setup', detail: 'No outputs' },
  ])(
    '[REQ-channel-036.S1] renders dot-form pill with decorative dot and "$label" text for $status',
    ({ status, label, detail }) => {
      renderWithProviders(<EntityStatusBadge status={status} detail={detail} />);

      const badge = screen.getByTestId(TID.entityStatusBadge);
      expect(badge).toHaveAttribute('data-status', status);
      expect(badge).toHaveTextContent(label);
      expect(hasStatusDotElement(badge)).toBe(true);
    },
  );

  it.each([
    {
      status: 'ready' as EntityStatus,
      expectedTooltip: 'Plan is valid and nothing is running.',
    },
    {
      status: 'producing' as EntityStatus,
      expectedTooltip: 'Production is running on this channel.',
    },
    {
      status: 'needs-you' as EntityStatus,
      expectedTooltip: 'Work is waiting for your review.',
    },
  ])(
    '[REQ-channel-036.S1] opens consequence tooltip on focus for $status status pill',
    async ({ status, expectedTooltip }) => {
      renderWithProviders(<EntityStatusBadge status={status} />);

      const badge = screen.getByTestId(TID.entityStatusBadge);
      fireEvent.focus(badge);

      const tooltip = await waitFor(() => screen.getByRole(UI.tooltipPopup.role), {
        timeout: 1500,
      });
      expect(tooltip).toHaveTextContent(expectedTooltip);
    },
  );
});
