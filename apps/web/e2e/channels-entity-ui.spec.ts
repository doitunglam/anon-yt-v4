import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  channelCard,
  descriptionCard,
  newestToast,
  openChannelDetail,
  openEditChannelModal,
  toastMessage,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

test('[REQ-channel-028.S1] [REQ-channel-028.S2] EntityStatusBadge shows Ready/Setup on list and detail and exposes plan refusal on hover, focus, and tap', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const finance = await channelsApi.create({
    name: 'Ready Finance',
    niche: 'finance',
    description: 'Valid plan.',
  });
  const custom = await channelsApi.create({
    name: 'Setup Custom',
    niche: 'custom',
    description: 'Empty plan.',
  });

  await page.goto('/channels');
  const readyCard = channelCard(page, 'Ready Finance');
  await expect(readyCard.getByTestId(TID.entityStatusBadge)).toHaveText('Ready');
  await expect(readyCard.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'ready');

  const setupCard = channelCard(page, 'Setup Custom');
  const setupBadge = setupCard.getByTestId(TID.entityStatusBadge);
  await expect(setupBadge).toHaveText('Setup');
  await expect(setupBadge).toHaveAttribute('data-status', 'setup');

  // Hover, focus, and click/tap all expose `"No outputs"` and Escape dismisses
  await setupBadge.hover();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveCount(0);

  await setupBadge.focus();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveCount(0);

  await setupBadge.click();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');

  await openChannelDetail(page, finance.id, 'Ready Finance');
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveCount(1);
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveText('Ready');

  await openChannelDetail(page, custom.id, 'Setup Custom');
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveCount(1);
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveText('Setup');
});

test('[REQ-channel-029.S1] [REQ-channel-030.S1] idle channel omits activity zone and renders five steps as a Timeline without numbering', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Timeline Finance',
    niche: 'finance',
    description: 'Five steps.',
  });

  await openChannelDetail(page, channel.id, 'Timeline Finance');

  await expect(page.getByTestId(TID.activityZone)).toHaveCount(0);
  await expect(page.getByText('Nothing in production')).toHaveCount(0);

  for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
    await expect(page.getByTestId(TID.stepTimelineItem(step))).toBeVisible();
  }
  await expect(page.getByText(/^\s*1\.\s+Topic/)).toHaveCount(0);
  await expect(page.getByText(/^\s*2\.\s+Investigation/)).toHaveCount(0);
});

test('[REQ-channel-030.S2] reorders outputs via mouse drag on handle, keyboard DnD, and row Menu Move up/down', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Reorder Finance',
    niche: 'finance',
    description: 'Reorder test.',
  });

  await openChannelDetail(page, channel.id, 'Reorder Finance');

  const assemblyStep = page.getByTestId(TID.stepTimelineItem('assembly'));
  const assemblyNames = async () =>
    assemblyStep.getByTestId(TID.outputItemName).allTextContents();

  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail A',
    'Thumbnail B',
    'Shorts',
  ]);

  // 1. Row Menu Move up on Thumbnail B
  const menuId = UI.outputActionsMenu('Thumbnail B');
  await assemblyStep.getByRole(menuId.role, { name: menuId.name }).click();
  await page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }).click();
  await expect(newestToast(page, 'Output plan saved')).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail B',
    'Thumbnail A',
    'Shorts',
  ]);

  // 2. Keyboard DnD on Thumbnail A handle (Space, ArrowUp, Space)
  const handleAId = UI.dragOutputHandle('Thumbnail A');
  const handleA = assemblyStep.getByRole(handleAId.role, { name: handleAId.name });
  await handleA.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(newestToast(page, 'Output plan saved')).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail A',
    'Thumbnail B',
    'Shorts',
  ]);

  // 3. Mouse drag on Thumbnail B handle onto Thumbnail A handle
  const handleBId = UI.dragOutputHandle('Thumbnail B');
  const handleB = assemblyStep.getByRole(handleBId.role, { name: handleBId.name });
  const boxB = await handleB.boundingBox();
  const boxA = await handleA.boundingBox();
  expect(boxB).not.toBeNull();
  expect(boxA).not.toBeNull();
  await page.mouse.move(boxB!.x + boxB!.width / 2, boxB!.y + boxB!.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxA!.x + boxA!.width / 2, boxA!.y + boxA!.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(newestToast(page, 'Output plan saved')).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail B',
    'Thumbnail A',
    'Shorts',
  ]);
});

test('[REQ-channel-031.S3] Add preset fields in CustomFieldsModal adds missing and restores removed preset fields', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Presets Channel',
    niche: 'finance',
    description: 'Presets test.',
  });
  // Keep only target-audience active (restoring/adding the rest via Add preset fields)
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    channelsApi.textField('Target Audience'),
  ]);

  await openChannelDetail(page, channel.id, 'Presets Channel');
  await page
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  const modal = page.getByRole(UI.customFieldsModal.role, { name: UI.customFieldsModal.name });
  await expect(modal).toBeVisible();

  await modal
    .getByRole(UI.addPresetFieldsButton.role, { name: UI.addPresetFieldsButton.name })
    .click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();

  const stored = await channelsApi.get(channel.id);
  const activeChannelKeys = stored.fieldDefinitions
    .filter((d) => d.level === 'channel' && !d.removed)
    .map((d) => d.key);
  expect(activeChannelKeys.filter((k) => k === 'target-audience')).toHaveLength(1);
  expect(activeChannelKeys).toContain('house-tone');
  expect(activeChannelKeys).toContain('disclaimer-tagline');
});

test('[REQ-channel-032.S1] [REQ-channel-032.S2] [REQ-channel-032.S3] Description card is read-only, dirty close confirms in place, and save updates summary card', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Modal Edit Channel',
    niche: 'finance',
    description: 'Initial lean description.',
  });

  await openChannelDetail(page, channel.id, 'Modal Edit Channel');

  // S1: Read-only card on detail page
  await expect(
    page.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name }),
  ).toHaveCount(0);
  await expect(descriptionCard(page)).toContainText('Initial lean description.');

  // S2: Dirty close confirms Discard changes / Keep editing
  const modal = await openEditChannelModal(page);
  const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
  });
  await descInput.fill('Dirty unsaved edit.');
  await page.keyboard.press('Escape');
  await expect(
    modal.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
  ).toBeVisible();
  await modal.getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }).click();
  await expect(descInput).toHaveValue('Dirty unsaved edit.');

  await page.keyboard.press('Escape');
  await modal
    .getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name })
    .click();
  await expect(modal).toHaveCount(0);
  await expect(descriptionCard(page)).toContainText('Initial lean description.');

  // S3: Save updates read-only summary card
  const modal2 = await openEditChannelModal(page);
  await modal2
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('Saved lean description.');
  await modal2
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(toastMessage(page, 'Saved')).toBeVisible();
  await expect(descriptionCard(page)).toContainText('Saved lean description.');
});
