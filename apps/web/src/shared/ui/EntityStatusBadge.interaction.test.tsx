import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';
import { EntityStatusBadge } from './EntityStatusBadge';
import { TID } from './test-ids';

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
