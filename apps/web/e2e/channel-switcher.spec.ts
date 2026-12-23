import type { Page } from '@playwright/test';
import { UI } from '../src/shared/ui/lib/test-ids.js';
import type { ChannelsApi } from './support/api.js';
import { expect, test } from './support/fixtures.js';
import { expectNoClippedText, expectReflow, expectTouchTargets44 } from './support/oracles.js';

async function seedTwo(api: ChannelsApi) {
  await api.removeAll();
  const first = await api.create({
    name: 'First channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  const second = await api.create({
    name: 'Second channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  return { first, second };
}

function switcher(page: Page) {
  return page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
}

async function pick(page: Page, name: string) {
  await switcher(page).click();
  const option = UI.channelSwitcherOption(name);
  await page.getByRole(option.role, { name: option.name, exact: true }).click();
}

test('[REQ-channel-026.S9] [REQ-channel-026.S10] switches from detail', async ({
  page,
  channelsApi,
}) => {
  const { first, second } = await seedTwo(channelsApi);
  await page.goto(`/channels/${first.id}`);
  await expect(switcher(page)).toHaveValue(first.name);
  await pick(page, second.name);
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}$`));
  const header = page
    .getByRole(UI.appHeader.role)
    .filter({ has: page.getByRole(UI.navBrandLink.role, { name: UI.navBrandLink.name }) });
  await expect(header.getByRole('heading', { level: 1 })).toHaveCount(0);
  const heading = page.getByRole(UI.channelDetailHeading(second.name).role, {
    name: second.name,
    level: 1,
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(heading).toHaveCSS('position', 'absolute');
});

test('[REQ-channel-026.S10] selects from Channels list', async ({ page, channelsApi }) => {
  const { second } = await seedTwo(channelsApi);
  await page.goto('/channels');
  await pick(page, second.name);
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}$`));
});

test('[REQ-channel-026.S11] reload on Jobs keeps the selected channel', async ({
  page,
  channelsApi,
}) => {
  const { first } = await seedTwo(channelsApi);
  await page.goto('/channels');
  await pick(page, first.name);
  await page.goto('/');
  await page.reload();
  await expect(switcher(page)).toHaveValue(first.name);
});

test('[REQ-channel-026.S11] stale persisted selection shows the placeholder', async ({
  page,
  channelsApi,
}) => {
  const { first } = await seedTwo(channelsApi);
  await page.goto('/channels');
  await pick(page, first.name);
  await page.goto('/');
  await channelsApi.remove(first.id);
  await page.reload();
  await expect(switcher(page)).toHaveValue('');
  await expect(switcher(page)).toHaveAttribute('placeholder', 'Select channel');
});

test('[REQ-channel-026.S12] keyboard alone filters and selects', async ({ page, channelsApi }) => {
  const { second } = await seedTwo(channelsApi);
  await page.goto('/channels');
  await expect(switcher(page)).toBeEnabled();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(switcher(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  await expect(
    page.getByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }),
  ).toHaveCount(0);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}$`));
});

test('[REQ-channel-026.S13] empty channel list disables the selector', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.goto('/channels');
  await expect(switcher(page)).toBeDisabled();
  await expect(switcher(page)).toHaveAttribute('placeholder', 'Select channel');
});

test('[REQ-channel-026.S12] [UIC-B4] [UIC-B3] 320px header meets layout and touch requirements', async ({
  page,
  channelsApi,
}) => {
  await seedTwo(channelsApi);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/channels');
  await expect(switcher(page)).toBeVisible();
  await expectReflow(page, 'channel switcher at 320px');
  await expectNoClippedText(page, 'channel switcher at 320px');
  await expectTouchTargets44(page, 'channel switcher at 320px');
});

test('[REQ-channel-026.S12] a short channel name is whole in the 320px header', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Hello',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/channels/${channel.id}`);
  await expect(switcher(page)).toHaveValue('Hello');
  const { text, box } = await switcher(page).evaluate((input) => ({
    text: input.scrollWidth,
    box: input.clientWidth,
  }));
  expect(text).toBeLessThanOrEqual(box);
  await expectTouchTargets44(page, 'short channel name at 320px');
});

for (const width of [320, 375]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`[REQ-channel-026.S12] 120-character channel ellipsizes at ${width}px in ${scheme}`, async ({
      page,
      channelsApi,
    }) => {
      await channelsApi.removeAll();
      const name = 'Long channel '.repeat(9) + 'abc';
      expect(name).toHaveLength(120);
      const channel = await channelsApi.create({
        name,
        niche: 'custom',
        language: 'English',
        description: '',
      });
      await page.setViewportSize({ width, height: 667 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`/channels/${channel.id}`);
      const selector = switcher(page);
      await expect(selector).toHaveValue(name);
      await expect(selector).toHaveCSS('text-overflow', 'ellipsis');
      await expectReflow(page, `long channel ${width}px ${scheme}`);
      await expectNoClippedText(page, `long channel ${width}px ${scheme}`);
    });
  }
}
