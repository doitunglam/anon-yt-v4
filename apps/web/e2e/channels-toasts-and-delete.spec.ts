import type { Page, Route } from '@playwright/test';
import {
  channelCard,
  customFieldsCard,
  newestToast,
  openChannelDetail,
  refetchOnReconnect,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 6 of the Channel test plan (specs/changes/channel/test-plan.md §2): every write on the
 * detail page answers with its pending toast and then its success toast, the owner deletes the
 * channel and lands back on the overview, and a second tab that was open on the deleted channel is
 * told `Channel not found` instead of showing it as live.
 */
/**
 * The toast that shows `text`, with its pending and success halves answered in order. Both halves
 * are matched whole: a repeated save shows the same message again while the earlier toast is still
 * on screen, and only the newest one is this action's, so neither half can be ambiguous.
 */
async function settleToast(
  page: Page,
  urlPattern: string,
  act: () => Promise<unknown>,
  pending: string,
  success: string,
): Promise<void> {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hold = async (route: Route): Promise<void> => {
    await held;
    await route.continue();
  };

  await page.route(urlPattern, hold);
  try {
    await act();
    await expect(
      page.locator('.toast--pending').getByText(pending, { exact: true }).last(),
    ).toBeVisible();
    release();
    await expect(newestToast(page, success)).toBeVisible();
    // N2: the settled action never leaves its pending toast behind.
    await expect(page.locator('.toast--pending').getByText(pending, { exact: true })).toHaveCount(
      0,
    );
  } finally {
    release();
    await page.unroute(urlPattern, hold);
  }
}

test('[REQ-channel-015.S4] [REQ-channel-019.S8] every write toasts pending then success, and a channel deleted elsewhere is not shown as live', async ({
  context,
  page: tabA,
  channelsApi,
}) => {
  // This journey names its channel uniquely: it asserts on the overview list, which also holds the
  // channels other spec files created earlier in the run.
  const channel = await channelsApi.create({
    name: 'Toast Coverage',
    niche: 'finance',
    description: 'Filings explained.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [channelsApi.textField('Tagline')]);
  await channelsApi.setFieldValues(channel.id, { tagline: 'Follow the money' });

  const tabB = await context.newPage();
  await openChannelDetail(tabA, channel.id, 'Toast Coverage');
  await openChannelDetail(tabB, channel.id, 'Toast Coverage');

  // 1. Step review toggle.
  await settleToast(
    tabA,
    `**/channels/${channel.id}/review-map/**`,
    () => tabA.getByRole('button', { name: 'Toggle script review' }).click(),
    'Updating review map…',
    'Step Script set to Auto',
  );

  // 2. Salvage change (an output-plan write).
  await settleToast(
    tabA,
    `**/channels/${channel.id}/output-plan`,
    () => tabA.getByLabel('Salvage').selectOption('manual'),
    'Saving output plan…',
    'Output plan saved',
  );

  // 3. A new custom field.
  await settleToast(
    tabA,
    `**/channels/${channel.id}/fields/channel`,
    async () => {
      await tabA.getByLabel('Field label').fill('Disclaimer Tagline');
      await tabA.getByRole('button', { name: 'Save fields' }).click();
    },
    'Saving fields…',
    'Fields saved',
  );
  await expect(customFieldsCard(tabA).getByText('Disclaimer Tagline')).toBeVisible();

  // 4. A metadata save and a field-value save: one owner click, two writes, one toast each.
  await settleToast(
    tabA,
    `**/channels/${channel.id}`,
    async () => {
      await tabA.getByLabel(/Channel description/i).fill('Filings explained, leanly.');
      await tabA.getByRole('button', { name: 'Save description' }).click();
    },
    'Saving…',
    'Saved',
  );
  await expect(tabA.getByRole('heading', { level: 1, name: 'Toast Coverage' })).toBeVisible();

  await settleToast(
    tabA,
    `**/channels/${channel.id}/field-values/**`,
    async () => {
      await tabA.getByLabel('Disclaimer Tagline', { exact: true }).fill('Not financial advice.');
      await tabA.getByRole('button', { name: 'Save description' }).click();
    },
    'Saving…',
    'Saved',
  );

  // 5. Delete: the toast, then back to the overview without the channel.
  await settleToast(
    tabA,
    `**/channels/${channel.id}`,
    async () => {
      await tabA.getByRole('button', { name: 'Delete channel' }).click();
      await tabA.getByRole('button', { name: 'Confirm delete' }).click();
    },
    'Deleting channel…',
    'Channel deleted',
  );
  await expect(tabA).toHaveURL(/\/channels$/);
  await expect(channelCard(tabA, 'Toast Coverage')).toHaveCount(0);
  expect((await channelsApi.list()).map((summary) => summary.id)).not.toContain(channel.id);

  // 6. The second tab, still open on the deleted channel, is told it is gone: a save answered
  // NOT_FOUND leaves the page showing `Channel not found` with no editors.
  await tabB.getByLabel(/Channel description/i).fill('Dirty after the delete.');
  await tabB.getByRole('button', { name: 'Save description' }).click();
  await expect(
    tabB
      .getByRole('status')
      .getByText(/^Save failed: /)
      .last(),
  ).toBeVisible();
  await expect(tabB.locator('.alert-error', { hasText: 'Channel not found' })).toBeVisible();
  await expect(tabB.getByRole('button', { name: 'Save description' })).toHaveCount(0);
  await expect(tabB.getByLabel(/Channel description/i)).toHaveCount(0);

  // And a plain refetch (no draft, no save) reaches the same state.
  const third = await channelsApi.create({
    name: 'Doomed Elsewhere',
    niche: 'custom',
    description: 'Short-lived.',
  });
  await openChannelDetail(tabB, third.id, 'Doomed Elsewhere');
  await channelsApi.remove(third.id);
  await refetchOnReconnect(tabB, third.id);
  await expect(tabB.locator('.alert-error', { hasText: 'Channel not found' })).toBeVisible();
  await expect(tabB.getByRole('button', { name: 'Save description' })).toHaveCount(0);
  await expect(tabB.getByLabel(/Channel description/i)).toHaveCount(0);
});
