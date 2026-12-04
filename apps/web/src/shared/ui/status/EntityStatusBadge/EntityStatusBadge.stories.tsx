import { Group, Paper, Stack, Title } from '@mantine/core';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { EntityStatusBadge } from './EntityStatusBadge';
import { TID, UI } from '../../lib/test-ids';

/**
 * UI & Visual layer (docs/testing-guide.md §6) for REQ-channel-036.S1: the shared dot-form
 * `EntityStatusBadge` across all four derived states (`Needs you`, `Producing`, `Ready`, `Setup`),
 * verifying rendered circular coloured dots distinct from the neutral pill background plus
 * refusal Popover / consequence Tooltip behaviour.
 */

function inspectRenderedDot(badge: HTMLElement) {
  const pillBg = window.getComputedStyle(badge).backgroundColor;
  const walker = document.createTreeWalker(badge, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    const el = node as HTMLElement;
    node = walker.nextNode();
    if (el.getAttribute('aria-hidden') !== 'true') continue;
    const rect = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    const radius = Number.parseFloat(cs.borderTopLeftRadius);
    const isCircle =
      rect.width >= 6 &&
      rect.height >= 6 &&
      Math.abs(rect.width - rect.height) <= 2 &&
      (cs.borderTopLeftRadius.includes('%') || radius >= rect.width / 2 - 1);
    const hasDistinctColor =
      cs.backgroundColor !== 'transparent' &&
      !cs.backgroundColor.endsWith(', 0)') &&
      cs.backgroundColor !== pillBg;
    if (isCircle && hasDistinctColor) {
      return { found: true, width: rect.width, height: rect.height, color: cs.backgroundColor };
    }
  }
  return { found: false, width: 0, height: 0, color: '' };
}

const meta = preview.meta({
  title: 'Shared/EntityStatusBadge',
  component: EntityStatusBadge,
});

export const AllDotFormStates = meta.story({
  name: '[REQ-channel-036.S1] Dot-form status pills across all four derived states',
  render: () => (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h4">
          Entity status pills
        </Title>
        <Group gap="sm">
          <EntityStatusBadge status="needs-you" />
          <EntityStatusBadge status="producing" />
          <EntityStatusBadge status="ready" />
          <EntityStatusBadge status="setup" detail="No outputs" />
        </Group>
      </Stack>
    </Paper>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('every status pill renders a circular coloured dot and visible label', async () => {
      const badges = canvas.getAllByTestId(TID.entityStatusBadge);
      await expect(badges).toHaveLength(4);
      const expected = [
        { status: 'needs-you', label: 'Needs you' },
        { status: 'producing', label: 'Producing' },
        { status: 'ready', label: 'Ready' },
        { status: 'setup', label: 'Setup' },
      ];
      for (const [index, spec] of expected.entries()) {
        const badge = badges[index]!;
        await expect(badge).toHaveAttribute('data-status', spec.status);
        await expect(badge).toHaveTextContent(spec.label);
        const dot = inspectRenderedDot(badge);
        await expect(dot.found).toBe(true);
      }
    });

    await step(
      'Setup info button opens its refusal Popover on click and closes on Escape',
      async () => {
        const setupBadge = canvas
          .getAllByTestId(TID.entityStatusBadge)
          .find((el) => el.getAttribute('data-status') === 'setup')!;
        await userEvent.click(setupBadge);
        await expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();
        const info = canvas.getByRole(UI.statusRefusalInfoButton.role, {
          name: UI.statusRefusalInfoButton.name,
        });
        await userEvent.click(info);
        await expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent(
          'No outputs',
        );
        await userEvent.keyboard('{Escape}');
        await waitFor(() => {
          expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull();
        });
      },
    );

    await step('Ready dot pill opens no Tooltip on hover', async () => {
      const readyBadge = canvas
        .getAllByTestId(TID.entityStatusBadge)
        .find((el) => el.getAttribute('data-status') === 'ready')!;
      await userEvent.hover(readyBadge);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(screen.queryByRole(UI.tooltipPopup.role)).toBeNull();
      await userEvent.unhover(readyBadge);
      await userEvent.pointer([{ target: readyBadge }, { target: document.body }]);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  },
});
