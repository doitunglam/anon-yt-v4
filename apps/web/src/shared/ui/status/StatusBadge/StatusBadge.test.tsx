import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import type { JobStatus } from '@aio/contract';
import { renderWithProviders } from '../../../../test/render';
import { theme } from '../../theme/theme';
import { StatusBadge } from './StatusBadge';
import { EntityStatusBadge } from '../EntityStatusBadge';
import { TID } from '../../lib/test-ids';

/** True when `root` contains the decorative `aria-hidden` status dot the token form requires. */
function hasStatusDot(root: HTMLElement): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    if ((node as HTMLElement).getAttribute('aria-hidden') === 'true') return true;
    node = walker.nextNode();
  }
  return false;
}

/** The status dot of a pill, or `null`. */
function dotOf(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-status-dot]');
}

describe('StatusBadge job status token form', () => {
  it.each([
    { status: 'queued' as JobStatus, label: 'Queued' },
    { status: 'running' as JobStatus, label: 'Running' },
    { status: 'awaiting_approval' as JobStatus, label: 'Awaiting approval' },
    { status: 'completed' as JobStatus, label: 'Completed' },
    { status: 'failed' as JobStatus, label: 'Failed' },
    { status: 'cancelled' as JobStatus, label: 'Cancelled' },
  ])(
    '[REQ-channel-036.S1] StatusBadge renders the dot-form pill with "$label" for $status',
    ({ status, label }) => {
      renderWithProviders(<StatusBadge status={status} />);

      const badge = screen.getByTestId(TID.statusBadge);
      expect(badge).toHaveAttribute('data-status', status);
      expect(badge).toHaveTextContent(label);
      expect(hasStatusDot(badge)).toBe(true);
    },
  );

  it('[REQ-channel-036.S1] StatusBadge paints its running dot in the app cobalt accent, the same role EntityStatusBadge uses', () => {
    renderWithProviders(
      <>
        <StatusBadge status="running" />
        <EntityStatusBadge status="producing" />
      </>,
    );

    const jobDot = dotOf(screen.getByTestId(TID.statusBadge));
    const entityDot = dotOf(screen.getByTestId(TID.entityStatusBadge));
    expect(jobDot).not.toBeNull();
    expect(entityDot).not.toBeNull();
    expect(jobDot!.style.background).toBe(entityDot!.style.background);
    expect(jobDot!.style.background).toContain('cobalt');
  });

  it('[REQ-channel-036.S1] an entity status pill and a job status pill render the one shared fully rounded shape', () => {
    renderWithProviders(
      <>
        <StatusBadge status="completed" />
        <EntityStatusBadge status="ready" />
      </>,
    );

    // The pill's radius is the CSS variable Mantine derives from the `radius` prop, so comparing it
    // compares the shape the two vocabularies actually ask for (a per-component `radius="sm"`
    // override collapsed the entity pill to 10px while job pills stayed fully rounded).
    const jobRadiusVar = screen.getByTestId(TID.statusBadge).style.getPropertyValue('--badge-radius');
    const entityRadiusVar = screen
      .getByTestId(TID.entityStatusBadge)
      .style.getPropertyValue('--badge-radius');
    expect(entityRadiusVar).toBe(jobRadiusVar);
    expect(entityRadiusVar).toBe('var(--mantine-radius-xl)');

    // …and that shared radius is the theme's largest soft radius, big enough to round the pill's
    // 26px height into two semicircular ends rather than a rounded rectangle.
    const sharedRadiusPx = Number.parseFloat(theme.radius?.xl ?? '');
    expect(sharedRadiusPx).toBeGreaterThanOrEqual(13);
  });

  it('[REQ-channel-036.S1] only the live running job status pulses; an at-rest status keeps a still dot', () => {
    renderWithProviders(
      <>
        <StatusBadge status="running" />
        <StatusBadge status="completed" />
      </>,
    );

    const [running, completed] = screen.getAllByTestId(TID.statusBadge);
    expect(running!.querySelector('[data-status-dot]')!.className).not.toBe(
      completed!.querySelector('[data-status-dot]')!.className,
    );
  });
});
