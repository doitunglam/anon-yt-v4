import { UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { expectNoClippedText, expectReflow, expectTouchTargets44 } from './support/oracles.js';

test('[REQ-channel-026.S9] [REQ-channel-026.S10] [REQ-channel-026.S11] switches from detail and list and restores on reload', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const first = await channelsApi.create({
    name: 'First channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  const second = await channelsApi.create({
    name: 'Second channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  await page.goto(`/channels/${first.id}`);
  const selector = page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  await expect(selector).toHaveValue(first.name);
  await selector.click();
  await page.getByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}$`));
  const header = page
    .getByRole(UI.appHeader.role)
    .filter({ has: page.getByRole(UI.navBrandLink.role, { name: UI.navBrandLink.name }) });
  await expect(header.getByRole('heading', { level: 1 })).toHaveCount(0);
  const heading = page.getByRole(UI.channelDetailHeading(second.name).role, {
    name: second.name,
    level: 1,
  });
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveCSS('position', 'absolute');
  await page.goto('/channels');
  await selector.click();
  await page.getByRole(UI.channelSwitcherOption(first.name).role, { name: first.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${first.id}$`));
  await page.goto('/');
  await page.reload();
  await expect(selector).toHaveValue(first.name);
  await channelsApi.remove(first.id);
  await page.reload();
  await expect(selector).toHaveValue('');
  await expect(selector).toHaveAttribute('placeholder', 'Select channel');
});

test('[REQ-channel-026.S12] keyboard filters and selects at 320px', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await channelsApi.create({
    name: 'First channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  const second = await channelsApi.create({
    name: 'Second channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/channels');
  const selector = page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  await selector.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  await expect(
    page.getByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }),
  ).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}$`));
  await expectReflow(page, 'channel switcher at 320px');
  await expectNoClippedText(page, 'channel switcher at 320px');
  await expectTouchTargets44(page, 'channel switcher at 320px');
});

test('[REQ-channel-026.S13] empty channel list disables the selector', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.goto('/channels');
  const selector = page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  await expect(selector).toBeDisabled();
  await expect(selector).toHaveAttribute('placeholder', 'Select channel');
});
