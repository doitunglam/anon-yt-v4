import type { Page } from '@playwright/test';
import {
  customFieldsCard,
  formField,
  newestToast,
  openChannelDetail,
  refetchOnReconnect,
  toastMessage,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 4 of the Channel test plan (specs/changes/channel/test-plan.md §2): two tabs of the same
 * channel, with one tab always a step behind. Each write from the stale tab is refused with the
 * server's conflict message, the page then shows the server's state, and a draft the owner is still
 * typing survives every refetch. Two browser pages share one cookie jar but not their React Query
 * caches, which is exactly the "two tabs" situation.
 */
/** Closes one toast by the exact message it shows, so a later assertion is never decided by an old
 * toast — and a toast that merely contains the text never counts as the one being closed. */
async function dismissToast(page: Page, text: string): Promise<void> {
  const toast = page.locator('.toast').filter({ has: page.getByText(text, { exact: true }) });
  await expect(toast).toHaveCount(1);
  await toast.getByRole('button', { name: 'Dismiss notification' }).click();
  await expect(toast).toHaveCount(0);
}

test('[REQ-channel-022.S3] [REQ-channel-023.S4] [REQ-channel-019.S4] [REQ-channel-019.S5] stale tabs recover from a plan and a definitions conflict, then save only their own edits', async ({
  context,
  page: tabA,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Filings explained.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    channelsApi.textField('Tagline'),
    channelsApi.textField('Sign-off'),
  ]);
  await channelsApi.setFieldValues(channel.id, {
    tagline: 'Follow the money',
    'sign-off': 'Stay curious',
  });

  const tabB = await context.newPage();
  await openChannelDetail(tabA, channel.id, 'Anon Analyst');
  await openChannelDetail(tabB, channel.id, 'Anon Analyst');

  // ---- 1. Plan conflict: tabA moves `script` to Auto, tabB then picks `Manual salvage` on its
  // stale plan. tabB's save is compare-and-set on the plan it read, so the server refuses it.
  const scriptToggleA = tabA.getByRole('button', { name: 'Toggle script review' });
  await expect(scriptToggleA).toHaveText('Owner');
  await scriptToggleA.click();
  await expect(toastMessage(tabA, 'Step Script set to Auto')).toBeVisible();
  await expect(scriptToggleA).toHaveText('Auto');

  const staleToggleB = tabB.getByRole('button', { name: 'Toggle script review' });
  await expect(staleToggleB).toHaveText('Owner');
  await tabB.getByLabel('Salvage').selectOption('manual');

  const planConflict = toastMessage(tabB, 'Save failed: Output plan changed elsewhere');
  await expect(planConflict).toBeVisible();
  // The page re-reads the server after a refused write: the newest plan is what it shows.
  await expect(staleToggleB).toHaveText('Auto');
  await expect(tabB.getByLabel('Salvage')).toHaveValue('ai');
  await expect(tabB.locator('.step-row').nth(2).locator('.status-badge--btn')).toHaveText([
    'Agent',
    'Agent',
    'Agent',
    'Agent',
  ]);

  const afterPlan = await channelsApi.get(channel.id);
  expect(afterPlan.outputPlan.salvage).toBe('ai');
  expect(
    afterPlan.outputPlan.types
      .filter((type) => type.step === 'script')
      .map((type) => type.approver),
  ).toEqual(['agent', 'agent', 'agent', 'agent']);
  await dismissToast(tabB, 'Save failed: Output plan changed elsewhere');

  // ---- 2. Definitions conflict: another tab relabels the channel field `Tagline` to `Motto`,
  // then tabB (still holding `Tagline` as its base) saves a new field.
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    { ...channelsApi.textField('Motto'), key: 'tagline' },
    { ...channelsApi.textField('Sign-off'), key: 'sign-off' },
  ]);
  await expect(tabB.getByLabel('Tagline', { exact: true })).toBeVisible();

  await tabB.getByLabel('Field label').fill('Sign-off 2');
  await tabB.getByRole('button', { name: 'Save fields' }).click();
  const definitionsConflict = toastMessage(
    tabB,
    'Save failed: Field definitions changed elsewhere',
  );
  await expect(definitionsConflict).toBeVisible();
  // The page re-reads: it shows `Motto`, and the new field the owner typed is still in the form.
  await expect(customFieldsCard(tabB).getByText('Motto')).toBeVisible();
  await expect(customFieldsCard(tabB).getByText('Tagline')).toHaveCount(0);
  await expect(tabB.getByLabel('Field label')).toHaveValue('Sign-off 2');

  const afterDefinitions = await channelsApi.get(channel.id);
  expect(
    afterDefinitions.fieldDefinitions
      .filter((definition) => definition.level === 'channel')
      .map((definition) => `${definition.key}:${definition.label}:${definition.removed}`),
  ).toEqual(['tagline:Motto:false', 'sign-off:Sign-off:false']);
  await dismissToast(tabB, 'Save failed: Field definitions changed elsewhere');

  // ---- 3. Concurrent metadata edit: tabB has an unsaved description, tabA saves a new
  // description and name. After tabB refetches, its draft and the `Changed elsewhere` badge stay,
  // while the clean name input follows the server.
  await tabB.getByLabel(/Channel description/i).fill('My draft.');
  await tabA.getByLabel(/Channel description/i).fill('Their version.');
  await tabA.getByLabel(/Channel name/i).fill('Renamed Elsewhere');
  await tabA.getByRole('button', { name: 'Save description' }).click();
  await expect(toastMessage(tabA, 'Saved')).toBeVisible();
  await expect(tabA.locator('h1')).toHaveText('Renamed Elsewhere');

  await refetchOnReconnect(tabB, channel.id);
  await expect(tabB.getByLabel(/Channel description/i)).toHaveValue('My draft.');
  await expect(formField(tabB, 'Channel description').getByText('Changed elsewhere')).toBeVisible();
  await expect(tabB.getByLabel(/Channel name/i)).toHaveValue('Renamed Elsewhere');
  await expect(formField(tabB, 'Channel name').getByText('Changed elsewhere')).toHaveCount(0);
  await expect(tabB.locator('h1')).toHaveText('Renamed Elsewhere');

  // ---- 4. The save from tabB sends only its two dirty inputs; the other tab's name and the
  // channel field it did not touch are preserved on the server.
  await tabB.getByLabel('Motto', { exact: true }).fill('My tagline');
  await channelsApi.setFieldValues(channel.id, { 'sign-off': 'Their sign-off' });

  const saveRequest = tabB.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().endsWith(`/channels/${channel.id}`),
  );
  await tabB.getByRole('button', { name: 'Save description' }).click();
  const patch = await saveRequest;
  expect(JSON.parse(patch.postData() ?? '{}')).toEqual({ description: 'My draft.' });

  await expect(newestToast(tabB, 'Saved')).toBeVisible();
  await expect(tabB.getByLabel(/Channel description/i)).toHaveValue('My draft.');
  await expect(formField(tabB, 'Channel description').getByText('Changed elsewhere')).toHaveCount(
    0,
  );

  const afterSave = await channelsApi.get(channel.id);
  expect(afterSave.name).toBe('Renamed Elsewhere');
  expect(afterSave.description).toBe('My draft.');
  expect(afterSave.channelFieldValues).toEqual({
    tagline: 'My tagline',
    'sign-off': 'Their sign-off',
  });
});
