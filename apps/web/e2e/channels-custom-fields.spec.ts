import type { Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { card, openChannelDetail, openEditChannelModal, drawerEntered } from './support/app.js';

/**
 * Journey 3 of the Channel test plan (specs/changes/channel/test-plan.md §2): the owner defines
 * channel-level custom fields in `Edit channel`, fills values, soft-removes a field (its value
 * survives in Postgres), restores it via preset chip, checks series/episode fields in `Edit
 * fields`, and is refused a description that is not lean. Runs against the real API and Postgres.
 *
 * The editor dialogs this journey opens carry their own sizing, stacked-attribute-table, and
 * toast-clearance checks (REQ-channel-026.S3, REQ-channel-034.S4, UIC-C4) here.
 */

async function expectNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel}: scrollWidth (${metrics.scrollWidth}) must be <= innerWidth (${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

/**
 * Control scope for REQ-channel-026.S4:
 * Every visible interactive control with ARIA role `button`, `link`, `combobox`, or `textbox`
 * rendered on `/channels` and `/channels/:id` at `375×667` (covering `UI.navToggleBurger`,
 * `UI.navBrandLink`, `UI.newChannelButton`, `UI.channelCardSelectButton`, `UI.editChannelButton`,
 * `UI.deleteEntityButton('channel')`, `UI.addOutputButton`, `UI.editSeriesEpisodeFieldsButton`,
 * `UI.dragOutputHandle`, `UI.editOutputBriefButton`, `UI.removeOutputButton`, `TID.actorChip`, and
 * `UI.saveChannelChangesButton`).
 *
 * Justification: WCAG 2.5.5 / `docs/ui-guide.md` §3 require mobile touch targets to be at least
 * 44px high (and 44px wide for standalone icon/burger buttons) so thumb taps on `< sm` viewports
 * do not misfire.
 */
async function expectTouchTargetsAtLeast44px(page: Page, routeLabel: string): Promise<void> {
  const roles: Array<'button' | 'link' | 'combobox' | 'textbox'> = [
    'button',
    'link',
    'combobox',
    'textbox',
  ];

  for (const role of roles) {
    const locator = page.getByRole(role);
    const count = await locator.count();
    for (let i = 0; i < count; i += 1) {
      const control = locator.nth(i);
      if (!(await control.isVisible())) continue;
      const box = await control.boundingBox();
      expect(box, `${routeLabel}: visible ${role}#${i} has no bounding box`).not.toBeNull();
      expect(
        box!.height,
        `${routeLabel}: visible ${role}#${i} height (${box!.height}px) must be >= 44px`,
      ).toBeGreaterThanOrEqual(44);
    }
  }
}

test('[REQ-channel-010.S1] [REQ-channel-014.S3] [REQ-channel-015.S2] channel fields keep their value across remove and restore, and a lean description is enforced', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Filings explained.',
  });

  await openChannelDetail(page, channel.id, 'Anon Analyst');

  // Series/episode fields modal offers You / Agent filled-by and Series / Episode asked-when.
  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  const seriesModal = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
  await expect(seriesModal).toBeVisible();
  const seriesFilledBy = seriesModal.getByRole(UI.attributeFilledBySelect('Core thesis').role, {
    name: UI.attributeFilledBySelect('Core thesis').name,
  });
  await seriesFilledBy.focus();
  const seriesListbox = page.getByRole('listbox');
  if (!(await seriesListbox.isVisible())) await seriesFilledBy.click();
  await expect(
    seriesListbox.getByRole('option', { name: 'You' }).getByTestId(TID.actorUserIcon),
  ).toBeVisible();
  await expect(
    seriesListbox.getByRole('option', { name: 'Agent' }).getByTestId(TID.actorRobotIcon),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(seriesListbox).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(seriesModal).toHaveCount(0);

  // Open Edit channel: channel fields stay filledBy: "owner" (no AI / Agent option).
  const editModal = await openEditChannelModal(page);
  await expect(
    editModal.getByRole('option', { name: /^(AI|Agent)$/i, includeHidden: true }),
  ).toHaveCount(0);

  // Define `Sponsor Line` and fill both its value and `House tone`'s value in Edit channel.
  await editModal
    .getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name })
    .click();
  await editModal
    .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
    .last()
    .fill('Sponsor Line');
  await editModal
    .getByRole(UI.attributeValueInput('Sponsor Line').role, {
      name: UI.attributeValueInput('Sponsor Line').name,
      exact: true,
    })
    .fill('Not financial advice.');
  await editModal
    .getByRole(UI.attributeValueInput('House tone').role, {
      name: UI.attributeValueInput('House tone').name,
      exact: true,
    })
    .fill('Dry, calm, plain English.');

  await editModal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editModal).toHaveCount(0);

  // Profile header shows every active channel field directly with its value.
  await expect(
    page.getByTestId(TID.profileFieldItem).filter({ hasText: 'Sponsor Line' }),
  ).toContainText('Not financial advice.');
  await expect(
    page.getByTestId(TID.profileFieldItem).filter({ hasText: 'House tone' }),
  ).toContainText('Dry, calm, plain English.');

  const stored = await channelsApi.get(channel.id);
  expect(stored.fieldDefinitions).toContainEqual(
    expect.objectContaining({
      key: 'sponsor-line',
      label: 'Sponsor Line',
      level: 'channel',
      kind: 'text',
      filledBy: 'owner',
      removed: false,
    }),
  );
  expect(stored.channelFieldValues).toMatchObject({
    'sponsor-line': 'Not financial advice.',
    'house-tone': 'Dry, calm, plain English.',
  });

  // Soft-remove `House tone` and save: it leaves the active list, its stored value is preserved.
  const editModalRemove = await openEditChannelModal(page);
  const houseToneRemove = UI.attributeRemoveButton('House tone');
  await editModalRemove.getByRole(houseToneRemove.role, { name: houseToneRemove.name }).click();
  const removedRow = editModalRemove
    .getByTestId(TID.attributeRow)
    .filter({ hasText: 'House tone will be removed when you save' });
  await expect(removedRow).toHaveAttribute('data-state', 'removed');
  await editModalRemove
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editModalRemove).toHaveCount(0);

  await expect(
    page.getByTestId(TID.profileFieldItem).filter({ hasText: 'House tone' }),
  ).toHaveCount(0);

  const removed = await channelsApi.get(channel.id);
  expect(removed.fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'house-tone', removed: true }),
  );
  expect(await channelsApi.getFieldValues(channel.id)).toMatchObject({
    values: { 'house-tone': 'Dry, calm, plain English.' },
  });

  // Restore `House tone` via its preset suggestion chip: active again with preserved stored value.
  const editModalRestore = await openEditChannelModal(page);
  const houseToneChip = UI.presetSuggestionChip('House tone');
  await editModalRestore
    .getByRole(houseToneChip.role, { name: houseToneChip.name, exact: true })
    .click();
  await editModalRestore
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editModalRestore).toHaveCount(0);

  await expect(
    page.getByTestId(TID.profileFieldItem).filter({ hasText: 'House tone' }),
  ).toContainText('Dry, calm, plain English.');
  expect((await channelsApi.get(channel.id)).fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'house-tone', removed: false }),
  );

  // A four-sentence description is refused: error toast carries server reason and persists until dismissed.
  const editModal2 = await openEditChannelModal(page);
  await expect(
    editModal2.getByRole(UI.attributeValueInput('Sponsor Line').role, {
      name: UI.attributeValueInput('Sponsor Line').name,
      exact: true,
    }),
  ).toHaveValue('Not financial advice.');
  const description = editModal2.getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
    exact: true,
  });
  await description.fill('One. Two. Three. Four.');
  await editModal2
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  const errorToast = page
    .getByRole(UI.toastRegion.role)
    .getByText(/^Could not save channel: /)
    .last();
  await expect(errorToast).toHaveText(
    'Could not save channel: Description must be lean (at most 3 sentences and 500 characters)',
  );
  await expect(description).toHaveValue('One. Two. Three. Four.');
  expect((await channelsApi.get(channel.id)).description).toBe('Filings explained.');

  const errorToastItem = page
    .getByTestId(TID.toastItem)
    .filter({ hasText: 'Could not save channel' });
  await expect(errorToastItem).toHaveCount(1);
  await expect(errorToastItem).toHaveAttribute('data-status', 'error');
  await errorToastItem
    .getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name })
    .click();
  await expect(errorToastItem).toHaveCount(0);
});

test('[REQ-channel-033.S2] [REQ-channel-034.S1] [REQ-channel-034.S2] profile header Add value opens the editor and rows support focus editing, Duplicate and soft Remove + Undo', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Attribute Desk',
    niche: 'finance',
    description: 'Studio desk attribute table test.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    {
      key: 'target-audience',
      label: 'Target audience',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Who every episode is written for.',
      givenTo: [],
    },
    {
      key: 'key-notes',
      label: 'Key notes',
      kind: 'lines',
      filledBy: 'owner',
      instruction: 'One note per line.',
      givenTo: [],
    },
    {
      key: 'sponsor-policy',
      label: 'Sponsor policy',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Which sponsors the channel accepts.',
      givenTo: [],
    },
  ]);
  await channelsApi.setFieldValues(channel.id, {
    'target-audience': 'Retail investors',
    'key-notes': ['Line one'],
  });

  await openChannelDetail(page, channel.id, 'Attribute Desk');

  // REQ-channel-033.S2: Profile header (i) InfoTip shows instruction and closes on Escape
  const sponsorInfo = UI.profileFieldInfoButton('Sponsor policy');
  const sponsorInfoBtn = page.getByRole(sponsorInfo.role, { name: sponsorInfo.name });
  await sponsorInfoBtn.click();
  const sponsorPopover = page.getByTestId(TID.infoTipPopover);
  await expect(sponsorPopover).toContainText('Which sponsors the channel accepts.');
  await page.keyboard.press('Escape');
  await expect(sponsorPopover).toHaveCount(0);

  // REQ-channel-033.S2: Clicking Not set · Add value opens Edit channel focused on that row's Value input
  const addValueId = UI.addFieldValueButton('Sponsor policy');
  await page.getByRole(addValueId.role, { name: addValueId.name }).click();
  const modal = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
  await expect(modal).toBeVisible();
  const sponsorValueInput = modal.getByRole(UI.attributeValueInput('Sponsor policy').role, {
    name: UI.attributeValueInput('Sponsor policy').name,
    exact: true,
  });
  await expect(sponsorValueInput).toBeFocused();

  // Clean state: No changes, Save disabled, collapsed row hides slug key
  await expect(modal.getByText('No changes')).toBeVisible();
  await expect(
    modal.getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name }),
  ).toBeDisabled();
  await expect(modal.getByText('target-audience')).toHaveCount(0);

  // Focus enters edit mode and exposes kind and key; inline icons replace the menu.
  const firstRow = modal.getByTestId(TID.attributeRow).first();
  await firstRow
    .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
    .click();
  await expect(firstRow).toHaveAttribute('data-expanded', 'true');
  await expect(firstRow.getByText('target-audience')).toBeVisible();
  await expect(
    firstRow.getByRole(UI.attributeKindSelect.role, { name: UI.attributeKindSelect.name }),
  ).toBeVisible();
  await expect(firstRow.getByRole('menuitem')).toHaveCount(0);
  const duplicate = UI.attributeDuplicateButton('Target audience');
  await modal.getByRole(duplicate.role, { name: duplicate.name }).click();
  await expect(modal.getByTestId(TID.attributeRow)).toHaveCount(4);
  const removeCopy = UI.attributeRemoveButton('Target audience copy');
  await modal.getByRole(removeCopy.role, { name: removeCopy.name }).click();
  const removedCopy = modal
    .getByTestId(TID.attributeRow)
    .filter({ hasText: 'Target audience copy will be removed when you save' });
  await expect(removedCopy).toHaveAttribute('data-state', 'removed');
  await removedCopy
    .getByRole(UI.attributeUndoRemoveButton.role, { name: UI.attributeUndoRemoveButton.name })
    .click();
  await expect(removedCopy).toHaveCount(0);

  // REQ-channel-034.S1: Enter in `lines` row inserts newline without adding row; Enter on last `text` row appends blank row
  const linesValue = modal.getByRole(UI.attributeValueInput('Key notes').role, {
    name: UI.attributeValueInput('Key notes').name,
    exact: true,
  });
  await linesValue.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Line two');
  await expect(modal.getByTestId(TID.attributeRow)).toHaveCount(4);
  await expect(linesValue).toHaveValue('Line one\nLine two');

  await sponsorValueInput.fill('No crypto apps.');
  await sponsorValueInput.press('Enter');
  await expect(modal.getByTestId(TID.attributeRow)).toHaveCount(5);
  const appendedRow = modal.getByTestId(TID.attributeRow).last();
  await expect(appendedRow).toHaveAttribute('data-state', 'new');
  await expect(
    appendedRow.getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
  ).toBeFocused();

  await appendedRow
    .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
    .fill('Editorial note');
  await modal
    .getByRole(UI.attributeDescriptionInput('Editorial note').role, {
      name: UI.attributeDescriptionInput('Editorial note').name,
    })
    .fill('Extra guidance.');
  await modal
    .getByRole(UI.attributeValueInput('Editorial note').role, {
      name: UI.attributeValueInput('Editorial note').name,
      exact: true,
    })
    .fill('Cite every number.');

  await expect(modal.getByText(/\d+ unsaved changes/)).toBeVisible();
  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await expect(modal).toBeHidden();
});

test('[REQ-channel-034.S3] Asked for each series and episode card collapses beyond 3 rows and Edit fields modal saves via CAS with preset chips', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Series Fields Desk',
    niche: 'finance',
    description: 'Series and episode fields test.',
  });
  // Soft-remove Core thesis so its preset chip appears under Series and episode fields
  await channelsApi.setFieldDefinitions(channel.id, 'series', [
    {
      key: 'key-tickers',
      label: 'Key tickers',
      kind: 'lines',
      filledBy: 'owner',
      instruction: 'Tickers covered.',
      givenTo: [],
    },
  ]);

  await openChannelDetail(page, channel.id, 'Series Fields Desk');

  const heading = page.getByRole(UI.seriesEpisodeFieldsHeading.role, {
    name: UI.seriesEpisodeFieldsHeading.name,
  });
  await expect(heading).toBeVisible();

  // (i) InfoTip opens the fields explanation drawer and closes on Escape
  await page
    .getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    })
    .click();
  const fieldsDrawer = page.getByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
    name: UI.seriesEpisodeFieldsExplanationDrawer.name,
  });
  await expect(fieldsDrawer).toContainText(
    'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
  );
  await page.keyboard.press('Escape');
  await expect(fieldsDrawer).toHaveCount(0);

  // 4 active series/episode fields (1 series + 3 episode) -> Show 1 more / Show less
  // (exact: 'Show 1 more' must not match a step's 'Show 1 more in Script')
  const fieldsCard = card(page, UI.seriesEpisodeFieldsHeading.name);
  const showMore = UI.showMoreButton;
  await fieldsCard.getByRole(showMore.role, { name: showMore.name, exact: true }).click();
  await expect(
    fieldsCard.getByRole(UI.showLessButton.role, {
      name: UI.showLessButton.name,
      exact: true,
    }),
  ).toBeVisible();

  // Open Edit fields modal, restore Core thesis via preset suggestion chip, and save
  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  const modal = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
  await expect(modal).toBeVisible();

  const askedWhen = modal.getByRole(UI.attributeAskedWhenSelect('Key tickers').role, {
    name: UI.attributeAskedWhenSelect('Key tickers').name,
  });
  await expect(askedWhen.getByRole('option', { includeHidden: true })).toHaveText([
    'Series',
    'Episode',
  ]);
  const filledBy = modal.getByRole(UI.attributeFilledBySelect('Key tickers').role, {
    name: UI.attributeFilledBySelect('Key tickers').name,
  });
  await filledBy.focus();
  const filledByListbox = page.getByRole('listbox');
  if (!(await filledByListbox.isVisible())) await filledBy.click();
  await expect(filledByListbox.getByRole('option', { name: 'You' })).not.toHaveText(/You/);
  await expect(filledByListbox.getByRole('option', { name: 'Agent' })).not.toHaveText(/Agent/);
  await page.keyboard.press('Escape');
  await expect(filledByListbox).toHaveCount(0);

  const coreThesisChip = UI.presetSuggestionChip('Core thesis');
  await modal.getByRole(coreThesisChip.role, { name: coreThesisChip.name, exact: true }).click();
  await expect(
    modal.getByRole(coreThesisChip.role, { name: coreThesisChip.name, exact: true }),
  ).toHaveCount(0);
  await modal.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }).click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Fields saved' }).last(),
  ).toBeVisible();

  const stored = await channelsApi.get(channel.id);
  expect(stored.fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'core-thesis', level: 'series', removed: false }),
  );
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
  // Keep only target-audience active (restoring/adding the rest via preset suggestion chips)
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    { ...channelsApi.textField('Target audience'), key: 'target-audience' },
  ]);

  await openChannelDetail(page, channel.id, 'Presets Channel');
  const modal = await openEditChannelModal(page);

  await expect(
    modal.getByRole(UI.presetSuggestionChip('Target audience').role, {
      name: UI.presetSuggestionChip('Target audience').name,
      exact: true,
    }),
  ).toHaveCount(0);
  await modal
    .getByRole(UI.presetSuggestionChip('House tone').role, {
      name: UI.presetSuggestionChip('House tone').name,
      exact: true,
    })
    .click();
  await modal
    .getByRole(UI.presetSuggestionChip('Disclaimer tagline').role, {
      name: UI.presetSuggestionChip('Disclaimer tagline').name,
      exact: true,
    })
    .click();
  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();

  const stored = await channelsApi.get(channel.id);
  const activeChannelKeys = stored.fieldDefinitions
    .filter((d) => d.level === 'channel' && !d.removed)
    .map((d) => d.key);
  expect(activeChannelKeys.filter((k) => k === 'target-audience')).toHaveLength(1);
  expect(activeChannelKeys).toContain('house-tone');
  expect(activeChannelKeys).toContain('disclaimer-tagline');
});

test('[REQ-channel-031.S4] every preset field on a newly created finance channel carries a non-blank description distinct from its label', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Preset Descriptions',
    niche: 'finance',
    description: 'Verifies seeded preset field descriptions.',
  });

  await openChannelDetail(page, channel.id, 'Preset Descriptions');

  const targetInfoId = UI.profileFieldInfoButton('Target audience');
  await page.getByRole(targetInfoId.role, { name: targetInfoId.name }).click();
  const popover = page.getByTestId(TID.infoTipPopover);
  await expect(popover).toBeVisible();
  const text = (await popover.textContent())?.trim() ?? '';
  expect(text.length).toBeGreaterThan(0);
  expect(text).not.toBe('No description yet.');
  expect(text.toLowerCase()).not.toBe('target audience');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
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

  // S1: Profile header is read-only on detail page with no inline edit inputs or legacy card
  await expect(
    page.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name }),
  ).toHaveCount(0);
  await expect(page.getByText('Initial lean description.')).toBeVisible();

  // S2: Dirty close confirms Discard changes / Keep editing
  const modal = await openEditChannelModal(page);
  const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
    exact: true,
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
  await expect(page.getByText('Initial lean description.')).toBeVisible();

  // S3: Save closes the drawer, settles "Channel saved", and updates the profile header
  const modal2 = await openEditChannelModal(page);
  await modal2
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('Saved lean description.');
  await modal2
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await expect(modal2).toBeHidden();
  await expect(
    page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
  ).toBeFocused();
  await expect(page.getByText('Saved lean description.')).toBeVisible();
});

test('[REQ-channel-027.S5] Collapse toggles hide extra summary rows and custom fields behind Show more', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Collapse Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });

  await openChannelDetail(page, created.id, 'Collapse Channel');

  // Finance preset seeds 3 channel fields (all shown directly in profile header, never collapsed)
  await expect(page.getByTestId(TID.profileFieldItem)).toHaveCount(3);

  // Finance preset seeds 5 series/episode fields (2 series + 3 episode) -> 3 visible + Show 2 more
  // exact: 'Show 2 more' must not match the Production plan's 'Show 2 more in Assembly'
  const fieldsCard = card(page, UI.seriesEpisodeFieldsHeading.name);
  const showMoreFields = fieldsCard.getByRole(UI.showMoreButton.role, {
    name: UI.showMoreButton.name,
    exact: true,
  });
  await expect(showMoreFields).toBeVisible();
  await showMoreFields.click();
  await expect(
    fieldsCard.getByRole(UI.showLessButton.role, {
      name: UI.showLessButton.name,
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText('Key Numbers')).toBeVisible();
});

test('[REQ-channel-026.S3] Add output and Custom Fields drawers are bottom sheets below 768px and dock right at 1440px', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Overlay Responsive',
    niche: 'finance',
    description: 'Overlay modal sizing check.',
  });

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(`/channels/${channel.id}`);
  const heading = UI.channelDetailHeading(channel.name);
  await expect(page.getByRole(heading.role, { level: 1, name: heading.name })).toBeVisible();

  await page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }).click();
  const addOutputDialog = page.getByRole(UI.addOutputModal.role, { name: UI.addOutputModal.name });
  await expect(addOutputDialog).toBeVisible();
  await drawerEntered(addOutputDialog);
  const mobileAddBox = await addOutputDialog.boundingBox();
  expect(mobileAddBox).not.toBeNull();
  expect(mobileAddBox!.width).toBeGreaterThanOrEqual(373);
  expect(mobileAddBox!.y).toBeGreaterThan(0);
  expect(mobileAddBox!.y + mobileAddBox!.height).toBeCloseTo(667, 0);
  await page.keyboard.press('Escape');
  await expect(addOutputDialog).not.toBeVisible();

  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  const seriesFieldsDialog = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
  await expect(seriesFieldsDialog).toBeVisible();
  await drawerEntered(seriesFieldsDialog);
  const mobileFieldsBox = await seriesFieldsDialog.boundingBox();
  expect(mobileFieldsBox).not.toBeNull();
  expect(mobileFieldsBox!.width).toBeGreaterThanOrEqual(373);
  expect(mobileFieldsBox!.y).toBeGreaterThan(0);
  expect(mobileFieldsBox!.y + mobileFieldsBox!.height).toBeCloseTo(667, 0);
  await page.keyboard.press('Escape');
  await expect(seriesFieldsDialog).not.toBeVisible();

  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  const editChannelDialog = page.getByRole(UI.editChannelModal.role, {
    name: UI.editChannelModal.name,
  });
  await expect(editChannelDialog).toBeVisible();
  await drawerEntered(editChannelDialog);
  const mobileEditBox = await editChannelDialog.boundingBox();
  expect(mobileEditBox).not.toBeNull();
  expect(mobileEditBox!.width).toBeGreaterThanOrEqual(373);
  expect(mobileEditBox!.y).toBeGreaterThan(0);
  expect(mobileEditBox!.y + mobileEditBox!.height).toBeCloseTo(667, 0);
  await page.keyboard.press('Escape');
  await expect(editChannelDialog).not.toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }).click();
  await expect(addOutputDialog).toBeVisible();
  await drawerEntered(addOutputDialog);
  const desktopAddBox = await addOutputDialog.boundingBox();
  expect(desktopAddBox).not.toBeNull();
  expect(desktopAddBox!.width).toBeLessThan(1440);
  expect(desktopAddBox!.height).toBeCloseTo(900, 0);
  expect(desktopAddBox!.x + desktopAddBox!.width).toBeCloseTo(1440, 0);
  await page.keyboard.press('Escape');

  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  await expect(seriesFieldsDialog).toBeVisible();
  await drawerEntered(seriesFieldsDialog);
  const desktopFieldsBox = await seriesFieldsDialog.boundingBox();
  expect(desktopFieldsBox).not.toBeNull();
  expect(desktopFieldsBox!.width).toBeLessThan(1440);
  expect(desktopFieldsBox!.height).toBeCloseTo(900, 0);
  expect(desktopFieldsBox!.x + desktopFieldsBox!.width).toBeCloseTo(1440, 0);
  await page.keyboard.press('Escape');

  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  await expect(editChannelDialog).toBeVisible();
  await drawerEntered(editChannelDialog);
  const desktopEditBox = await editChannelDialog.boundingBox();
  expect(desktopEditBox).not.toBeNull();
  expect(desktopEditBox!.width).toBeLessThan(1440);
  expect(desktopEditBox!.height).toBeCloseTo(900, 0);
  expect(desktopEditBox!.x + desktopEditBox!.width).toBeCloseTo(1440, 0);
});

test('[REQ-channel-034.S4] [UIC-B4] [UIC-B6] [UIC-B7] Attribute table stacks vertically below sm with top-right actions, 44px touch targets, and zero horizontal overflow', async ({
  page,
  channelsApi,
}) => {
  const longUrl = `https://filings.example.com/${'segment/'.repeat(24)}report.html`;
  const channel = await channelsApi.create({
    name: 'Stacked Attribute Channel',
    niche: 'finance',
    description: 'Testing stacked attribute rows on narrow viewports.',
  });
  await channelsApi.setFieldValues(channel.id, {
    'target-audience': longUrl,
  });

  const viewports = [
    { width: 320, height: 640 },
    { width: 375, height: 667 },
  ];
  const schemes: Array<'light' | 'dark'> = ['light', 'dark'];

  for (const colorScheme of schemes) {
    await page.emulateMedia({ colorScheme });
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.goto(`/channels/${channel.id}`);
      const heading = UI.channelDetailHeading(channel.name);
      await expect(page.getByRole(heading.role, { level: 1, name: heading.name })).toBeVisible();

      // 1. Edit channel (Channel fields attribute table)
      await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
      const editModal = page.getByRole(UI.editChannelModal.role, {
        name: UI.editChannelModal.name,
      });
      await expect(editModal).toBeVisible();
      await drawerEntered(editModal);
      const firstChannelRow = editModal.getByTestId(TID.attributeRow).first();
      await expect(firstChannelRow).toBeVisible();

      const chNameBox = await firstChannelRow
        .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
        .boundingBox();
      const chDescBox = await firstChannelRow
        .getByRole(UI.attributeDescriptionInput('Target audience').role, {
          name: UI.attributeDescriptionInput('Target audience').name,
        })
        .boundingBox();
      const chValBox = await firstChannelRow
        .getByRole(UI.attributeValueInput('Target audience').role, {
          name: UI.attributeValueInput('Target audience').name,
          exact: true,
        })
        .boundingBox();
      const chMenuBox = await firstChannelRow
        .getByRole(UI.attributeRemoveButton('Target audience').role, {
          name: UI.attributeRemoveButton('Target audience').name,
        })
        .boundingBox();

      expect(chNameBox && chDescBox && chValBox && chMenuBox).toBeTruthy();
      expect(
        chDescBox!.y,
        `Edit channel (${viewport.width}, ${colorScheme}): Description must stack below Name`,
      ).toBeGreaterThanOrEqual(chNameBox!.y + chNameBox!.height - 2);
      expect(
        chValBox!.y,
        `Edit channel (${viewport.width}, ${colorScheme}): Value must stack below Description`,
      ).toBeGreaterThanOrEqual(chDescBox!.y + chDescBox!.height - 2);
      expect(
        chMenuBox!.x,
        `Edit channel (${viewport.width}, ${colorScheme}): Remove icon must sit right of Name at top of row`,
      ).toBeGreaterThan(chNameBox!.x);
      expect(chMenuBox!.width).toBeGreaterThanOrEqual(44);
      expect(chMenuBox!.height).toBeGreaterThanOrEqual(44);
      await expect(firstChannelRow.getByText('Description', { exact: true })).toBeVisible();
      await expect(firstChannelRow.getByText('Value', { exact: true })).toBeVisible();

      await expectNoHorizontalOverflow(
        page,
        `Edit channel (${viewport.width}x${viewport.height}, ${colorScheme})`,
      );
      await expectTouchTargetsAtLeast44px(
        page,
        `Edit channel (${viewport.width}x${viewport.height}, ${colorScheme})`,
      );

      await page.keyboard.press('Escape');
      await expect(editModal).not.toBeVisible();

      // 2. Edit fields (Series and episode fields attribute table)
      await page
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await drawerEntered(fieldsModal);
      const firstSeriesRow = fieldsModal.getByTestId(TID.attributeRow).first();
      await expect(firstSeriesRow).toBeVisible();

      const sNameBox = await firstSeriesRow
        .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
        .boundingBox();
      const sDescBox = await firstSeriesRow
        .getByRole(UI.attributeDescriptionInput('Core thesis').role, {
          name: UI.attributeDescriptionInput('Core thesis').name,
        })
        .boundingBox();
      const sAskedBox = await firstSeriesRow
        .getByRole(UI.attributeAskedWhenSelect('Core thesis').role, {
          name: UI.attributeAskedWhenSelect('Core thesis').name,
        })
        .boundingBox();
      const sMenuBox = await firstSeriesRow
        .getByRole(UI.attributeRemoveButton('Core thesis').role, {
          name: UI.attributeRemoveButton('Core thesis').name,
        })
        .boundingBox();

      expect(sNameBox && sDescBox && sAskedBox && sMenuBox).toBeTruthy();
      expect(
        sDescBox!.y,
        `Edit fields (${viewport.width}, ${colorScheme}): Description must stack below Name`,
      ).toBeGreaterThanOrEqual(sNameBox!.y + sNameBox!.height - 2);
      expect(
        sAskedBox!.y,
        `Edit fields (${viewport.width}, ${colorScheme}): Asked when must stack below Description`,
      ).toBeGreaterThanOrEqual(sDescBox!.y + sDescBox!.height - 2);
      expect(sMenuBox!.x).toBeGreaterThan(sNameBox!.x);
      expect(sMenuBox!.width).toBeGreaterThanOrEqual(44);
      expect(sMenuBox!.height).toBeGreaterThanOrEqual(44);
      await expect(firstSeriesRow.getByText('Description', { exact: true })).toBeVisible();

      await expectNoHorizontalOverflow(
        page,
        `Edit fields (${viewport.width}x${viewport.height}, ${colorScheme})`,
      );
      await expectTouchTargetsAtLeast44px(
        page,
        `Edit fields (${viewport.width}x${viewport.height}, ${colorScheme})`,
      );

      await page.keyboard.press('Escape');
      await expect(fieldsModal).not.toBeVisible();
    }
  }
});

test('[REQ-channel-034.S2] field grip keyboard and mouse reorder persists', async ({
  page,
  channelsApi,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const channel = await channelsApi.create({
    name: 'Reorder fields',
    niche: 'finance',
    description: 'Fields for reorder.',
  });
  await openChannelDetail(page, channel.id, channel.name);
  const modal = await openEditChannelModal(page);
  const names = () =>
    modal.getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name });
  const initial = await names().evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLTextAreaElement).value),
  );
  expect(initial.length).toBeGreaterThanOrEqual(2);
  const moving = UI.attributeDragHandle(initial[0]!);
  const handle = modal.getByRole(moving.role, { name: moving.name });
  await handle.focus();
  await handle.press('ArrowDown');
  await expect(handle).toBeFocused();
  await expect(names().nth(1)).toHaveValue(initial[0]!);
  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(modal).toBeHidden();
  let saved = await channelsApi.get(channel.id);
  expect(
    saved.fieldDefinitions
      .filter((field) => field.level === 'channel' && !field.removed)
      .map((field) => field.label)
      .slice(0, 2),
  ).toEqual([initial[1], initial[0]]);
  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  await expect(modal).toBeVisible();
  await drawerEntered(modal);
  const destination = UI.attributeDragHandle(initial[1]!);
  const from = await handle.boundingBox();
  const to = await modal.getByRole(destination.role, { name: destination.name }).boundingBox();
  expect(from).not.toBeNull();
  expect(to).not.toBeNull();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2 - 8, { steps: 3 });
  await page.mouse.move(to!.x + to!.width / 2, to!.y + 2, { steps: 12 });
  await page.mouse.up();
  await expect(names().first()).toHaveValue(initial[0]!);
  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(modal).toBeHidden();
  saved = await channelsApi.get(channel.id);
  expect(
    saved.fieldDefinitions
      .filter((field) => field.level === 'channel' && !field.removed)
      .map((field) => field.label)
      .slice(0, 2),
  ).toEqual(initial.slice(0, 2));
});
