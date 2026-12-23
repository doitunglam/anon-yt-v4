import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  channelCard,
  clearToasts,
  findContext,
  openChannelDetail,
  toastContaining,
  drawerEntered,
} from './support/app.js';

import { openContextPage } from './support/contexts.js';
import { seedBoundaryProfile } from './support/profiles.js';
import { expectNoCounts } from './support/oracles.js';

/**
 * Journey 1 of the Channel test plan (specs/changes/channel/test-plan.md §2, REQ-channel-013,
 * REQ-channel-037): the owner creates both kinds of channel through the `New channel` `Modal` with
 * niche picker cards, reads every readiness and review-pause signal on the Studio desk cards, and
 * opens a channel's detail page. The list-level identity, singular-count, and empty-state checks
 * (REQ-channel-028, UIC-D1, UIC-D6) run here because this journey reaches those states.
 */

async function openNewChannelModal(page: Page, index = 0): Promise<Locator> {
  await page
    .getByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name })
    .nth(index)
    .click();
  const modal = page.getByRole(UI.newChannelModal.role, { name: UI.newChannelModal.name });
  await expect(modal).toBeVisible();
  await drawerEntered(modal);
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

  await expect(toastContaining(page, 'Channel created')).toBeVisible();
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
  await expect(toastContaining(page, 'Channel created')).toBeVisible();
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
  await expect(toastContaining(page, 'Channel created')).toBeVisible();
  await clearToasts(page);

  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();

  const finance = channelCard(page, 'Anon Analyst');
  await expect(finance.getByText('AA', { exact: true })).toBeVisible();
  await expect(finance.getByTestId(TID.entityStatusBadge)).toHaveText('Ready');
  await expect(finance.getByText('Idle', { exact: true })).toHaveCount(0);
  const financeMeta = finance.getByTestId(TID.channelCardMeta);
  await expect(financeMeta.getByTestId(TID.categoryText).first()).toContainText('Finance');
  await expect(financeMeta).not.toContainText('14 outputs');
  await expect(financeMeta).not.toContainText('5 review pauses');
  await expect(financeMeta).not.toContainText('8 fields');
  await expect(finance).not.toContainText(/owner gates|Full vibe/i);
  await expect(finance).toContainText('Plain-English breakdowns of public filings.');

  const custom = channelCard(page, 'Lab');
  const customBadge = custom.getByTestId(TID.entityStatusBadge);
  await expect(customBadge).toHaveText('Setup');
  await expect(custom.getByText('Ready', { exact: true })).toHaveCount(0);
  await expect(custom.getByText('Idle', { exact: true })).toHaveCount(0);
  await custom
    .getByRole(UI.statusRefusalInfoButton.role, { name: UI.statusRefusalInfoButton.name })
    .click();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');
  const customMeta = custom.getByTestId(TID.channelCardMeta);
  await expect(customMeta.getByTestId(TID.categoryText).first()).toContainText('Custom');
  await expect(customMeta).not.toContainText('0 outputs');
  await expect(customMeta).not.toContainText('No review pauses');
  await expect(customMeta).not.toContainText('4 fields');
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
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    UI.outputPlanSectionHeading.name,
    UI.seriesEpisodeFieldsHeading.name,
  ]);
  await expect(page.getByTestId(TID.activityZone)).toHaveCount(0);
  await expect(page.getByText('Nothing in production')).toHaveCount(0);
  const headerMeta = page.getByTestId(TID.channelHeaderMeta);
  await expect(headerMeta).toContainText('Finance niche');
  await expect(headerMeta).toContainText('English');
  await expect(headerMeta).not.toContainText('14 outputs per episode');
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

  await expect(toastContaining(page, 'Channel created')).toBeVisible();
  await expect(modal).toHaveCount(0);

  // Below sm (375x667), New channel is a bottom sheet with a page gap.
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/channels');
  const mobileModal = await openNewChannelModal(page, 0);
  const box = await mobileModal.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(370);
  expect(box!.y).toBeGreaterThan(0);
  expect(box!.y + box!.height).toBeCloseTo(667, 0);
  await mobileModal
    .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
    .click();
  await expect(mobileModal).toHaveCount(0);
});

/** `RULE-choice-select`: a language is picked from a list, never typed as free text. */
test('[REQ-channel-037.S2] [REQ-channel-033.S1] the owner searches and picks a language when creating and when editing a channel', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.goto('/channels');
  const create = await openNewChannelModal(page);
  await create
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Kênh Tài Chính');

  const createLanguage = create.getByRole(UI.channelLanguageInput.role, {
    name: UI.channelLanguageInput.name,
  });
  await expect(createLanguage).toHaveValue('English');
  await createLanguage.click();
  await expect(page.getByRole('option', { name: 'French', exact: true })).toBeVisible();
  await createLanguage.fill('viet');
  await expect(page.getByRole('option')).toHaveText(['Vietnamese']);
  await page.getByRole('option', { name: 'Vietnamese', exact: true }).click();
  await expect(createLanguage).toHaveValue('Vietnamese');
  await create
    .getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name })
    .click();
  await expect(toastContaining(page, 'Channel created')).toBeVisible();
  const [created] = await channelsApi.list();
  expect(created?.language).toBe('Vietnamese');

  await openChannelDetail(page, created!.id, 'Kênh Tài Chính');
  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  const edit = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
  const editLanguage = edit.getByRole(UI.channelDetailLanguageInput.role, {
    name: UI.channelDetailLanguageInput.name,
  });
  await expect(editLanguage).toHaveValue('Vietnamese');
  // Text that names no language is not kept as one.
  await editLanguage.click();
  await editLanguage.fill('Klingon');
  await expect(page.getByRole('option')).toHaveCount(0);
  await editLanguage.press('Tab');
  await expect(editLanguage).toHaveValue('Vietnamese');

  await editLanguage.click();
  await page.getByRole('option', { name: 'French', exact: true }).click();
  await edit
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(toastContaining(page, 'Channel saved')).toBeVisible();
  expect((await channelsApi.get(created!.id)).language).toBe('French');
});

test('[REQ-channel-028.S1] [REQ-channel-028.S2] EntityStatusBadge shows Ready/Setup on list and detail and opens plan refusal only via info trigger', async ({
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
  await expect(readyCard.getByTestId(TID.entityStatusBadge)).toHaveAttribute(
    'data-status',
    'ready',
  );

  const setupCard = channelCard(page, 'Setup Custom');
  const setupBadge = setupCard.getByTestId(TID.entityStatusBadge);
  await expect(setupBadge).toHaveText('Setup');
  await expect(setupBadge).toHaveAttribute('data-status', 'setup');

  await setupBadge.hover();
  await page.waitForTimeout(400);
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveCount(0);
  const info = setupCard.getByRole(UI.statusRefusalInfoButton.role, {
    name: UI.statusRefusalInfoButton.name,
  });
  await info.click();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');

  await openChannelDetail(page, finance.id, 'Ready Finance');
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveCount(1);
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveText('Ready');

  await openChannelDetail(page, custom.id, 'Setup Custom');
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveCount(1);
  await expect(page.getByTestId(TID.entityStatusBadge)).toHaveText('Setup');
});

test('[REQ-channel-027.S1] channel card answers pointer hover and keyboard focus on /channels', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    language: 'English',
    description: 'Macro finance explainers.',
  });

  await page.goto('/channels');
  const card = channelCard(page, 'Anon Analyst');
  await expect(card).toBeVisible();

  const rest = await card.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return {
      cursor: cs.cursor,
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderColor,
      boxShadow: cs.boxShadow,
    };
  });

  await card.hover();
  await expect
    .poll(async () => {
      const hovered = await card.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return {
          cursor: cs.cursor,
          backgroundColor: cs.backgroundColor,
          borderColor: cs.borderColor,
          boxShadow: cs.boxShadow,
        };
      });
      return (
        hovered.cursor === 'pointer' &&
        (hovered.backgroundColor !== rest.backgroundColor ||
          hovered.borderColor !== rest.borderColor ||
          hovered.boxShadow !== rest.boxShadow)
      );
    })
    .toBe(true);

  const selectBtn = card.getByRole(UI.channelCardSelectButton('Anon Analyst').role, {
    name: UI.channelCardSelectButton('Anon Analyst').name,
  });
  await selectBtn.focus();
  await expect(selectBtn).toBeFocused();
});

test('[REQ-channel-027.S2] truncated channel description expands deliberately', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await channelsApi.create({
    name: 'Macro Watch',
    niche: 'finance',
    language: 'English',
    description:
      'Weekly macroeconomic breakdowns covering central bank liquidity, treasury yields, credit spreads, and long-horizon equity cycles in plain language.',
  });
  await page.goto('/channels');
  const card = channelCard(page, 'Macro Watch');
  const description = card.getByTestId(TID.channelCardDescription);
  await description.hover();
  await page.waitForTimeout(400);
  await expect(page.getByRole(UI.tooltipPopup.role)).toHaveCount(0);
  const expand = UI.fadeClampExpand('Description');
  await card.getByRole(expand.role, { name: expand.name }).click();
  await expect(description).toContainText('long-horizon equity cycles');
  const collapse = UI.fadeClampCollapse('Description');
  await expect(card.getByRole(collapse.role, { name: collapse.name })).toBeVisible();
});

test('[UIC-D6] a single output and review do not produce counts', async ({ page, channelsApi }) => {
  await channelsApi.removeAll();
  const boundary = await seedBoundaryProfile(channelsApi);
  await page.goto('/channels');
  const card = channelCard(page, boundary.oneOutput.name);
  await expect(card).not.toContainText(/\b1 (output|review pause|field)\b/i);
  await openChannelDetail(page, boundary.oneOutput.id, boundary.oneOutput.name);
  await expectNoCounts(page, 'one output boundary');
});

test('[UIC-D6] channel list and detail omit unrequested counts', async ({ page, channelsApi }) => {
  await channelsApi.removeAll();
  const boundary = await seedBoundaryProfile(channelsApi);
  await page.goto('/channels');
  await expect(channelCard(page, boundary.oneOutput.name)).toBeVisible();
  await expectNoCounts(page, 'channel list');
  await openChannelDetail(page, boundary.oneOutput.id, boundary.oneOutput.name);
  await expectNoCounts(page, 'channel detail');
});

test('[UIC-D1] empty states name what is missing and offer the single creation action rather than a blank box', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();

  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await session.page.goto('/channels');

    const emptyBox = session.page.getByTestId(TID.channelsEmptyState);
    await expect(emptyBox).toBeVisible();
    await expect(session.page.getByTestId(TID.channelCard)).toHaveCount(0);

    const box = await emptyBox.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(30);

    // Names what is missing with zero explainer copy (RULE-no-explainer, D1, D4).
    await expect(emptyBox).toContainText('No channels yet');
    await expect(
      session.page.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
    ).toHaveCount(0);

    // Single creation action opens New channel Modal.
    const emptyNewBtn = emptyBox.getByRole(UI.newChannelButton.role, {
      name: UI.newChannelButton.name,
    });
    await expect(emptyNewBtn).toBeVisible();
    await emptyNewBtn.click();

    const modal = session.page.getByRole(UI.newChannelModal.role, {
      name: UI.newChannelModal.name,
    });
    await expect(modal).toBeVisible();
    const createBtn = modal.getByRole(UI.createChannelButton.role, {
      name: UI.createChannelButton.name,
    });
    await expect(createBtn).toBeVisible();
    await expect(createBtn).toBeDisabled();

    await modal
      .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
      .fill('First Custom Channel');
    await modal
      .getByRole(UI.nicheOptionButton('Custom').role, {
        name: UI.nicheOptionButton('Custom').name,
      })
      .click();
    await expect(createBtn).toBeEnabled();
    await createBtn.click();

    await expect(toastContaining(session.page, 'Channel created')).toBeVisible();

    // Detail page of an empty custom channel names missing outputs and offers Add output.
    const topicStep = session.page.getByTestId(TID.stepTimelineItem('topic'));
    await expect(topicStep).toContainText('No outputs in this step');
    await expect(
      session.page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }),
    ).toBeEnabled();

    // Returning to /channels removes the empty state and shows the created channel card.
    await session.page
      .getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name })
      .click();
    await expect(channelCard(session.page, 'First Custom Channel')).toBeVisible();
    await expect(emptyBox).toHaveCount(0);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});
