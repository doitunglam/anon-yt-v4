import type { ReactElement, ReactNode } from 'react';
import { AppShell, Anchor, Burger, Group, ThemeIcon } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { FilmSlateIcon } from '@phosphor-icons/react';
import { expect, screen, userEvent, within } from 'storybook/test';
import preview, { type AppGlobals, type AppParameters } from '../../../../../.storybook/preview';
import { UI } from '../../../../shared/ui';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { ChannelSwitcher } from './ChannelSwitcher';

/**
 * UI layer for REQ-channel-026.S9/S11/S12/S13 (docs/testing-guide.md §6): the shell header's
 * channel switcher in every state the header can be in, light and dark.
 *
 * The stories render the real `AppShell.Header` contents (burger, icon-only brand, switcher), not
 * the whole route tree: whether the switcher is disabled, empty or long-named is a fact about the
 * channel list and the current channel, which each story supplies directly. Interaction facts that
 * need a route (route precedence, persistence, navigation) are proved in `routes/__root.test.tsx`
 * and `e2e/channel-switcher.spec.ts`.
 */

const meta = preview.meta({
  title: 'Shell/Channel switcher',
  component: ChannelSwitcher,
  parameters: { layout: 'fullscreen' },
});

const NAMES = ['Anon Analyst', 'Macro Watch', 'Lab Notes'];

function channels(count: number, name?: (index: number) => string) {
  return Array.from({ length: count }, (_, index) =>
    makeDefaultChannelDetail({
      id: `ch_${index + 1}`,
      name: name?.(index) ?? NAMES[index] ?? `Channel ${index + 1}`,
    }),
  );
}

/** The `AppShell.Header` contents the switcher lives in, at the shell's own 56px height. */
function HeaderFrame({ children }: { children: ReactNode }) {
  const [opened, burger] = useDisclosure(false);

  return (
    <AppShell header={{ height: 56 }}>
      <AppShell.Header>
        <Group h="100%" px="md" gap="sm" wrap="nowrap" justify="space-between">
          <Group gap="sm" wrap="nowrap" miw={0}>
            <Burger
              opened={opened}
              onClick={burger.toggle}
              hiddenFrom="sm"
              size="sm"
              mih={44}
              miw={44}
              aria-label={UI.navToggleBurger.name}
              aria-expanded={opened}
            />
            <Anchor
              href="#main"
              aria-label={UI.navBrandLink.name}
              underline="never"
              miw={{ base: 44, sm: 'auto' }}
            >
              <ThemeIcon
                size={28}
                radius="xs"
                aria-hidden
                bg="var(--mantine-color-text)"
                c="var(--mantine-color-body)"
              >
                <FilmSlateIcon size={16} />
              </ThemeIcon>
            </Anchor>
            {children}
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <span />
      </AppShell.Main>
    </AppShell>
  );
}

/**
 * One header state in one scheme. `tags` is deliberately not passed through a spread: Storybook
 * drops an annotation that arrives that way, so each story below passes it literally.
 */
function headerStory(
  initial: ReturnType<typeof makeDefaultChannelDetail>[],
  colorScheme: 'light' | 'dark',
  currentChannelId: string | null,
): {
  globals: AppGlobals;
  parameters: AppParameters;
  render: () => ReactElement;
} {
  return {
    globals: { colorScheme },
    parameters: { apiClient: () => createFakeChannelServer(initial).client },
    render: () => (
      <HeaderFrame>
        <ChannelSwitcher currentChannelId={currentChannelId} onSelectChannel={() => {}} />
      </HeaderFrame>
    ),
  };
}

/**
 * What every state story shares: the header has no `h1` (D15: the page owns it), the switcher is
 * present under its `Channel` name, and it shows the expected channel name or placeholder.
 */
async function expectHeaderState(
  canvasElement: HTMLElement,
  expected: { value: string; disabled?: boolean },
) {
  const canvas = within(canvasElement);
  const switcher = await canvas.findByRole(UI.channelSwitcher.role, {
    name: UI.channelSwitcher.name,
  });
  await expect(switcher).toBeVisible();
  await expect(canvas.queryAllByRole('heading', { level: 1, hidden: true })).toHaveLength(0);
  await expect(switcher).toHaveValue(expected.value);
  if (expected.disabled) await expect(switcher).toBeDisabled();
  else await expect(switcher).toBeEnabled();
}

const detail = headerStory(channels(3), 'light', 'ch_1');
const detailDark = headerStory(channels(3), 'dark', 'ch_1');

export const ChannelDetail = meta.story({
  name: '[REQ-channel-026.S9] Channel detail',
  ...detail,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: 'Anon Analyst' });
  },
});

export const ChannelDetailDark = meta.story({
  name: '[REQ-channel-026.S9] Channel detail in dark',
  ...detailDark,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: 'Anon Analyst' });
  },
});

const list = headerStory(channels(3), 'light', null);
const listDark = headerStory(channels(3), 'dark', null);

export const ChannelsList = meta.story({
  name: '[REQ-channel-026.S10] Channels list',
  ...list,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: '' });
  },
});

export const ChannelsListDark = meta.story({
  name: '[REQ-channel-026.S10] Channels list in dark',
  ...listDark,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: '' });
  },
});

const jobs = headerStory(channels(3), 'light', 'ch_2');
const jobsDark = headerStory(channels(3), 'dark', 'ch_2');

export const JobsWithPick = meta.story({
  name: '[REQ-channel-026.S11] Jobs with a restored pick',
  ...jobs,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: 'Macro Watch' });
  },
});

export const JobsWithPickDark = meta.story({
  name: '[REQ-channel-026.S11] Jobs with a restored pick in dark',
  ...jobsDark,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: 'Macro Watch' });
  },
});

const empty = headerStory([], 'light', null);
const emptyDark = headerStory([], 'dark', null);

export const NoChannels = meta.story({
  name: '[REQ-channel-026.S13] No channels disables the switcher',
  ...empty,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: '', disabled: true });
  },
});

export const NoChannelsDark = meta.story({
  name: '[REQ-channel-026.S13] No channels disables the switcher in dark',
  ...emptyDark,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: '', disabled: true });
  },
});

/** 120 characters, the boundary both the red UT and the e2e name (REQ-channel-026.S12). */
const LONG_NAME = 'Long channel '.repeat(9) + 'abc';

const long = headerStory(
  channels(1, () => LONG_NAME),
  'light',
  'ch_1',
);
const longDark = headerStory(
  channels(1, () => LONG_NAME),
  'dark',
  'ch_1',
);

export const LongChannelName = meta.story({
  name: '[REQ-channel-026.S12] 120-character name ellipsizes',
  ...long,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: LONG_NAME });
    const switcher = await within(canvasElement).findByRole(UI.channelSwitcher.role, {
      name: UI.channelSwitcher.name,
    });
    // The input paints its own ellipsis, so a long name never overflows the header (RULE-row-rhythm).
    await expect(getComputedStyle(switcher as HTMLElement).textOverflow).toBe('ellipsis');
  },
});

export const LongChannelNameDark = meta.story({
  name: '[REQ-channel-026.S12] 120-character name ellipsizes in dark',
  ...longDark,
  play: async ({ canvasElement }) => {
    await expectHeaderState(canvasElement, { value: LONG_NAME });
  },
});

/**
 * `REQ-channel-026.S12`: a keyboard-only owner opens the list, filters it, and closes it with
 * `Escape`. Selecting navigates, so that half is the e2e's. It starts from the list (nothing
 * current), which is also where an owner first needs the control.
 */
export const KeyboardFiltering = meta.story({
  name: '[REQ-channel-026.S12] keyboard filters and closes the list',
  tags: ['no-visual'],
  ...list,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const switcher = await canvas.findByRole(UI.channelSwitcher.role, {
      name: UI.channelSwitcher.name,
    });
    switcher.focus();
    await expect(document.activeElement).toBe(switcher);
    await userEvent.keyboard('{Enter}Macro');
    // The options render in a portal above the header, so they are found on the document, not in
    // the story canvas.
    const option = UI.channelSwitcherOption('Macro Watch');
    await expect(await screen.findByRole(option.role, { name: option.name })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(screen.queryByRole(option.role, { name: option.name })).toBeNull();
  },
});

export const InsidePressKeepsDropdownOpen = meta.story({
  name: '[RULE-inside-press-keeps-open] clicking non-option content inside dropdown keeps ChannelSwitcher open',
  tags: ['no-visual'],
  ...detail,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const switcher = await canvas.findByRole(UI.channelSwitcher.role, {
      name: UI.channelSwitcher.name,
    });
    await userEvent.click(switcher);
    await userEvent.clear(switcher);
    await userEvent.type(switcher, 'zzz-no-match');

    const empty = await screen.findByText('No channel by that name');
    await expect(empty).toBeVisible();

    // Clicking the non-focusable empty notice or the dropdown padding box must keep it open.
    await userEvent.click(empty);
    await expect(switcher).toHaveAttribute('aria-expanded', 'true');
    await expect(switcher).toHaveValue('zzz-no-match');

    const dropdown = empty.closest('[role="presentation"]');
    if (dropdown instanceof HTMLElement) {
      await userEvent.click(dropdown);
      await expect(switcher).toHaveAttribute('aria-expanded', 'true');
      await expect(switcher).toHaveValue('zzz-no-match');
    }

    // Clicking outside closes the dropdown and restores the current channel label.
    await userEvent.click(canvasElement);
    await expect(switcher).toHaveAttribute('aria-expanded', 'false');
    await expect(switcher).toHaveValue('Anon Analyst');
  },
});
