import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import { channelCard, clearToasts, openChannelDetail } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 1 of the Channel test plan (specs/changes/channel/test-plan.md §2, REQ-channel-013,
 * REQ-channel-037): the owner creates both kinds of channel through the `New channel` `Modal` with
 * niche picker cards, reads every readiness and review-pause signal on the Studio desk cards, and
 * opens a channel's detail page.
 */

function toastContaining(page: Page, text: string): Locator {
  return page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem).filter({ hasText: text });
}

async function openNewChannelModal(page: Page, index = 0): Promise<Locator> {
  await page
    .getByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name })
    .nth(index)
    .click();
  const modal = page.getByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name });
  await expect(modal).toBeVisible();
  return modal;
}

test('[REQ-channel-013.S2] owner creates a channel from the overview form', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.goto('/channels');
  await expect(
    page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
  ).toBeVisible();
  await expect(page.getByTestId(TID.channelsEmptyState)).toContainText('No channels yet');
  await expect(
    page.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
  ).toHaveCount(0);

  const modal = await openNewChannelModal(page);
  await modal
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Macro Watch');
  const financeCard = modal.getByRole(UI.nicheOptionButton('Finance').role, {
    name: UI.nicheOptionButton('Finance').name,
  });
  await financeCard.click();
  await expect(financeCard).toHaveAttribute('aria-pressed', 'true');
  await modal
    .getByRole(UI.channelDescriptionInput.role, { name: UI.channelDescriptionInput.name })
    .fill('Macro data explainers.');

  await modal.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name }).click();

  await expect(toastContaining(page, 'Macro Watch created.').last()).toBeVisible();
  await expect(toastContaining(page, 'Add outputs to finish setup.')).toHaveCount(0);
  const macroHeading = UI.channelDetailHeading('Macro Watch');
  await expect(
    page.getByRole(macroHeading.role, { level: 1, name: macroHeading.name }),
  ).toBeVisible();

  const listed = await channelsApi.list();
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({
    name: 'Macro Watch',
    niche: 'finance',
    description: 'Macro data explainers.',
    language: 'English',
    planValid: true,
    planRefusal: null,
    outputCount: 14,
    ownerGateCount: 5,
    fullVibe: false,
  });

  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();
  await expect(channelCard(page, 'Macro Watch')).toBeVisible();
  await expect(page.getByText('No channels yet', { exact: true })).toHaveCount(0);
});

test('[REQ-channel-013.S1] [REQ-channel-014.S1] overview shows each channel’s readiness and opens the layered detail cards', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.goto('/channels');
  await expect(page.getByTestId(TID.channelsEmptyState)).toContainText('No channels yet');

  // A finance channel: the 14-type preset plan is valid and five steps wait for the owner.
  const firstModal = await openNewChannelModal(page);
  await firstModal
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Anon Analyst');
  await firstModal
    .getByRole(UI.nicheOptionButton('Finance').role, {
      name: UI.nicheOptionButton('Finance').name,
    })
    .click();
  await firstModal
    .getByRole(UI.channelDescriptionInput.role, { name: UI.channelDescriptionInput.name })
    .fill('Plain-English breakdowns of public filings.');
  await firstModal
    .getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name })
    .click();
  await expect(toastContaining(page, 'Anon Analyst created.').last()).toBeVisible();
  await expect(toastContaining(page, 'Add outputs to finish setup.')).toHaveCount(0);
  await clearToasts(page);

  // A custom channel: no preset, so the plan is refused with `No outputs` and no review pauses.
  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();
  const secondModal = await openNewChannelModal(page);
  await secondModal
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Lab');
  await secondModal
    .getByRole(UI.nicheOptionButton('Custom').role, {
      name: UI.nicheOptionButton('Custom').name,
    })
    .click();
  await secondModal
    .getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name })
    .click();
  await expect(
    toastContaining(page, 'Lab created. Add outputs to finish setup.').last(),
  ).toBeVisible();
  await clearToasts(page);

  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();

  const finance = channelCard(page, 'Anon Analyst');
  await expect(finance.getByText('AA', { exact: true })).toBeVisible();
  await expect(finance.getByTestId(TID.entityStatusBadge)).toHaveText('Ready');
  await expect(finance.getByText('Idle', { exact: true })).toHaveCount(0);
  const financeMeta = finance.getByTestId(TID.channelCardMeta);
  await expect(financeMeta.getByTestId(TID.categoryText).first()).toContainText('Finance');
  await expect(financeMeta).toContainText('14 outputs');
  await expect(financeMeta).toContainText('5 review pauses');
  await expect(financeMeta).toContainText('8 fields');
  await expect(finance).not.toContainText(/owner gates|Full vibe/i);
  await expect(finance).toContainText('Plain-English breakdowns of public filings.');

  const custom = channelCard(page, 'Lab');
  const customBadge = custom.getByTestId(TID.entityStatusBadge);
  await expect(customBadge).toHaveText('Setup');
  await expect(custom.getByText('Ready', { exact: true })).toHaveCount(0);
  await expect(custom.getByText('Idle', { exact: true })).toHaveCount(0);
  await customBadge.click();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');
  const customMeta = custom.getByTestId(TID.channelCardMeta);
  await expect(customMeta.getByTestId(TID.categoryText).first()).toContainText('Custom');
  await expect(customMeta).toContainText('0 outputs');
  await expect(customMeta).toContainText('No review pauses');
  await expect(customMeta).toContainText('4 fields');
  await expect(custom).not.toContainText(/owner gates|Full vibe/i);

  const listed = await channelsApi.list();
  expect(listed).toHaveLength(2);
  const financeSummary = listed.find((channel) => channel.name === 'Anon Analyst');
  const customSummary = listed.find((channel) => channel.name === 'Lab');
  expect(financeSummary).toMatchObject({
    niche: 'finance',
    outputCount: 14,
    planValid: true,
    planRefusal: null,
    ownerGateCount: 5,
    fullVibe: false,
  });
  expect(customSummary).toMatchObject({
    niche: 'custom',
    outputCount: 0,
    planValid: false,
    planRefusal: 'No outputs',
    ownerGateCount: 0,
    fullVibe: true,
  });

  // Opening the finance channel: URL carries its id, profile header + 2 workspace cards render.
  const financeId = financeSummary?.id;
  const selectFinance = UI.channelCardSelectButton('Anon Analyst');
  await finance.getByRole(selectFinance.role, { name: selectFinance.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${financeId}$`));
  await openChannelDetail(page, String(financeId), 'Anon Analyst');
  // The route also composes `ChannelSeriesSection` below `ChannelDetailPage`, so scope the
  // channel workspace heading check to the channel's own section cards (REQ-series-013, REQ-channel-014.M1).
  await expect(page.getByTestId(TID.sectionCard).getByRole('heading', { level: 2 })).toHaveText([
    UI.outputPlanSectionHeading.name,
    UI.seriesEpisodeFieldsHeading.name,
  ]);
  await expect(page.getByTestId(TID.activityZone)).toHaveCount(0);
  await expect(page.getByText('Nothing in production')).toHaveCount(0);
  const headerMeta = page.getByTestId(TID.channelHeaderMeta);
  await expect(headerMeta).toContainText('Finance niche');
  await expect(headerMeta).toContainText('English');
  await expect(headerMeta).toContainText('14 outputs per episode');
});

test('[REQ-channel-037.S1] [REQ-channel-037.S2] Studio desk /channels overview renders header CTA, dashed grid-end card, and New channel Modal with niche picker cards', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns.',
  });
  await channelsApi.create({
    name: 'Lab',
    niche: 'custom',
    description: '',
  });

  await page.goto('/channels');
  await expect(
    page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: UI.channelsPageHeading.name }),
  ).toHaveCount(0);
  await expect(
    page.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
  ).toHaveCount(0);

  // Header primary button + dashed New channel card ending the grid.
  const newTriggers = page.getByRole(UI.newChannelButton.role, {
    name: UI.newChannelButton.name,
  });
  await expect(newTriggers).toHaveCount(2);

  // Clicking the dashed grid-end card opens New channel Modal.
  const modal = await openNewChannelModal(page, 1);
  const financeBtn = modal.getByRole(UI.nicheOptionButton('Finance').role, {
    name: UI.nicheOptionButton('Finance').name,
  });
  const customBtn = modal.getByRole(UI.nicheOptionButton('Custom').role, {
    name: UI.nicheOptionButton('Custom').name,
  });
  await expect(financeBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(customBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(
    modal.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name }),
  ).toBeDisabled();

  await customBtn.click();
  await expect(customBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(financeBtn).toHaveAttribute('aria-pressed', 'false');

  await modal
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Macro Watch');
  await modal
    .getByRole(UI.channelDescriptionInput.role, { name: UI.channelDescriptionInput.name })
    .fill('Macro explainers.');
  await modal.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name }).click();

  await expect(
    toastContaining(page, 'Macro Watch created. Add outputs to finish setup.').last(),
  ).toBeVisible();
  await expect(modal).toHaveCount(0);

  // Below sm (375x667), New channel Modal renders fullScreen.
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/channels');
  const mobileModal = await openNewChannelModal(page, 0);
  const box = await mobileModal.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(370);
  expect(box!.height).toBeGreaterThanOrEqual(660);
  await mobileModal
    .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
    .click();
  await expect(mobileModal).toHaveCount(0);
});
