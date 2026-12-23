import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/render';
import {
  ENTITY_STATUS_COLORS,
  ENTITY_STATUS_LABELS,
  EntityStatusBadge,
  deriveChannelStatus,
  type EntityStatus,
} from './EntityStatusBadge';
import { TID, UI } from '../../lib/test-ids';

describe('EntityStatusBadge pure status maps and derivation', () => {
  it('[REQ-channel-028.S1] exposes exact status labels for every EntityStatus', () => {
    const expected: Record<EntityStatus, string> = {
      'needs-you': 'Needs you',
      producing: 'Producing',
      ready: 'Ready',
      setup: 'Setup',
    };
    expect(ENTITY_STATUS_LABELS).toStrictEqual(expected);
  });

  it('[REQ-channel-028.S1] exposes exact shared status-to-colour mapping for every EntityStatus', () => {
    const expected: Record<EntityStatus, string> = {
      'needs-you': 'yellow',
      producing: 'cobalt',
      ready: 'teal',
      setup: 'red',
    };
    expect(ENTITY_STATUS_COLORS).toStrictEqual(expected);
  });

  it.each([
    {
      name: 'Needs you wins when waitingCount > 0 even if producing and planValid are true',
      source: {
        planValid: true,
        activity: { producing: true, waitingCount: 2, activeItemsCount: 3 },
      },
      expected: 'needs-you' as EntityStatus,
    },
    {
      name: 'Needs you wins at boundary waitingCount = 1 even when producing and planValid are false',
      source: {
        planValid: false,
        activity: { producing: false, waitingCount: 1, activeItemsCount: 1 },
      },
      expected: 'needs-you' as EntityStatus,
    },
    {
      name: 'Producing wins when waitingCount = 0 and producing = true even if planValid = true',
      source: {
        planValid: true,
        activity: { producing: true, waitingCount: 0, activeItemsCount: 2 },
      },
      expected: 'producing' as EntityStatus,
    },
    {
      name: 'Producing wins when waitingCount = 0 and producing = true even if planValid = false',
      source: {
        planValid: false,
        activity: { producing: true, waitingCount: 0, activeItemsCount: 1 },
      },
      expected: 'producing' as EntityStatus,
    },
    {
      name: 'Ready applies when idle and planValid = true',
      source: {
        planValid: true,
        activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      },
      expected: 'ready' as EntityStatus,
    },
    {
      name: 'Setup applies when idle and planValid = false (refused plan never Ready)',
      source: {
        planValid: false,
        activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      },
      expected: 'setup' as EntityStatus,
    },
    {
      name: 'Non-positive waitingCount (-1) does not trigger Needs you',
      source: {
        planValid: false,
        activity: { producing: false, waitingCount: -1, activeItemsCount: 0 },
      },
      expected: 'setup' as EntityStatus,
    },
  ])('[REQ-channel-028.S1] deriveChannelStatus: $name', ({ source, expected }) => {
    expect(deriveChannelStatus(source)).toBe(expected);
  });
});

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

describe('EntityStatusBadge deliberate refusal explanation', () => {
  afterEach(() => vi.useRealTimers());

  it('[REQ-channel-028.S2] neither focus nor hover opens the refusal explanation', () => {
    vi.useFakeTimers();
    renderWithProviders(<EntityStatusBadge status="setup" detail="No outputs" />);
    const badge = screen.getByTestId(TID.entityStatusBadge);
    fireEvent.focus(badge);
    expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument();
    fireEvent.pointerEnter(badge, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(400));
    expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument();
  });

  it('[REQ-channel-028.S2] activating the info button reveals refusal', () => {
    renderWithProviders(<EntityStatusBadge status="setup" detail="No outputs" />);
    fireEvent.click(screen.getByRole(UI.statusRefusalInfoButton.role, { name: UI.statusRefusalInfoButton.name }));
    expect(screen.getByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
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

  it.each(['ready', 'producing', 'needs-you'] as const)(
    '[REQ-channel-036.S1] focus opens no tooltip for %s',
    async (status) => {
      vi.useFakeTimers();
      renderWithProviders(<EntityStatusBadge status={status} />);
      fireEvent.focus(screen.getByTestId(TID.entityStatusBadge));
      await act(async () => vi.advanceTimersByTimeAsync(400));
      expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
    },
  );
});
