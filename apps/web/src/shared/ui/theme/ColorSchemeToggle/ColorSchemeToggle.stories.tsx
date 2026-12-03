import type { ReactElement, ReactNode } from 'react';
import { AppShell, Anchor, Group } from '@mantine/core';
import { expect, userEvent, within } from 'storybook/test';
import preview, { type AppGlobals, type AppParameters } from '../../../../../.storybook/preview';
import { ColorSchemeToggle } from './ColorSchemeToggle';
import { UI } from '../../lib/test-ids';

/**
 * UI layer for REQ-channel-026.S7 (docs/testing-guide.md §6): the shell's colour-scheme control in
 * both schemes.
 *
 * The story renders the real `AppShell.Header` contents (brand + toggle) rather than the whole shell
 * router, so the `play` function can flip the scheme and read `data-mantine-color-scheme` without a
 * journey's data. Each story runs Mantine's own colour-scheme manager
 * (`colorSchemeControl: 'toggle'`) instead of the toolbar's forced scheme, because a forced provider
 * ignores `setColorScheme` by design; both are tagged `no-visual` since the page stories carry the
 * header's pixels.
 */

const meta = preview.meta({
  title: 'Shell/Colour scheme toggle',
  component: ColorSchemeToggle,
  parameters: { layout: 'fullscreen' },
});

function HeaderFrame({ children }: { children: ReactNode }) {
  return (
    <AppShell header={{ height: 56 }}>
      <AppShell.Header>
        <Group h="100%" px="md" gap="sm" wrap="nowrap" justify="space-between">
          <Anchor href="#main" size="md" fw={700} c="var(--mantine-color-text)" underline="never">
            {UI.navBrandLink.name}
          </Anchor>
          {children}
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <p>{UI.channelsPageHeading.name}</p>
      </AppShell.Main>
    </AppShell>
  );
}

/** The scheme Mantine currently paints, as the pre-paint script and Mantine both set it. */
function paintedScheme(): string | null {
  return document.documentElement.getAttribute('data-mantine-color-scheme');
}

/**
 * What both stories share: the header's real contents, driving the scheme itself, starting from the
 * scheme the story is about.
 *
 * `tags` is deliberately not part of this object. Storybook reads a story's annotations from the
 * `meta.story({...})` argument itself, and a `tags` value that arrives through a spread is dropped:
 * the built `index.json` then lists the story without `no-visual`, so the visual layer captures it.
 * Each story below therefore passes `tags: ['no-visual']` literally.
 */
const drivenStory = (
  colorScheme: 'light' | 'dark',
): {
  globals: AppGlobals;
  parameters: AppParameters;
  render: () => ReactElement;
} => ({
  globals: { colorScheme },
  parameters: { colorSchemeControl: 'toggle' },
  render: () => (
    <HeaderFrame>
      <ColorSchemeToggle />
    </HeaderFrame>
  ),
});

async function expectSchemeFlip(
  canvasElement: HTMLElement,
  from: 'light' | 'dark',
  to: 'light' | 'dark',
) {
  const canvas = within(canvasElement);
  const toggle = await canvas.findByRole('button', { name: UI.colorSchemeToggle.name });

  await expect(paintedScheme()).toBe(from);
  await userEvent.click(toggle);
  await expect(paintedScheme()).toBe(to);
}

export const Light = meta.story({
  name: '[REQ-channel-026.S7] Light',
  tags: ['no-visual'],
  ...drivenStory('light'),
  play: async ({ canvasElement, step }) => {
    await step('a light OS paints the page light', async () => {
      await expectSchemeFlip(canvasElement, 'light', 'dark');
    });
  },
});

export const Dark = meta.story({
  name: '[REQ-channel-026.S7] Dark',
  tags: ['no-visual'],
  ...drivenStory('dark'),
  play: async ({ canvasElement, step }) => {
    await step('a dark OS paints the page dark', async () => {
      await expectSchemeFlip(canvasElement, 'dark', 'light');
    });
  },
});
