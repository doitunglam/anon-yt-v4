import { TID, UI } from '../src/shared/ui/test-ids.js';
import { openChannelDetail, openEditChannelModal } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 3 of the Channel test plan (specs/changes/channel/test-plan.md §2): the owner defines
 * channel-level custom fields in `Edit channel`, fills values, soft-removes a field (its value
 * survives in Postgres), restores it via preset chip, checks series/episode fields in `Edit
 * fields`, and is refused a description that is not lean. Runs against the real API and Postgres.
 */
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
  await seriesFilledBy.click();
  const seriesListbox = page.getByRole('listbox');
  await expect(seriesListbox.getByRole('option')).toHaveText(['You', 'Agent']);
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
  const houseToneMenu = UI.attributeRowMenu('House tone');
  await editModalRemove.getByRole(houseToneMenu.role, { name: houseToneMenu.name }).click();
  await page
    .getByRole(UI.attributeRemoveMenuItem.role, { name: UI.attributeRemoveMenuItem.name })
    .click();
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
    .getByText(/^Save failed: /)
    .last();
  await expect(errorToast).toHaveText(
    'Save failed: Description must be lean (at most 3 sentences and 500 characters)',
  );
  await expect(description).toHaveValue('One. Two. Three. Four.');
  expect((await channelsApi.get(channel.id)).description).toBe('Filings explained.');

  const errorToastItem = page.getByTestId(TID.toastItem).filter({ hasText: 'Save failed' });
  await expect(errorToastItem).toHaveCount(1);
  await expect(errorToastItem).toHaveAttribute('data-status', 'error');
  await errorToastItem
    .getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name })
    .click();
  await expect(errorToastItem).toHaveCount(0);
});

test('[REQ-channel-033.S2] [REQ-channel-034.S1] [REQ-channel-034.S2] profile header Add value deep-links into Edit channel and attribute table supports Enter-to-add, Expand/Collapse, Move, Duplicate, and soft Remove + Undo', async ({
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
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    'Which sponsors the channel accepts.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toHaveCount(0);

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

  // REQ-channel-034.S2: Expand reveals Kind, mono slug key, and expanded Value; Collapse hides them
  const audienceMenu = UI.attributeRowMenu('Target audience');
  await modal.getByRole(audienceMenu.role, { name: audienceMenu.name }).click();
  await page
    .getByRole(UI.attributeExpandMenuItem.role, { name: UI.attributeExpandMenuItem.name })
    .click();
  const firstRow = modal.getByTestId(TID.attributeRow).first();
  await expect(firstRow).toHaveAttribute('data-expanded', 'true');
  await expect(firstRow.getByText('target-audience')).toBeVisible();
  await expect(
    firstRow.getByRole(UI.attributeKindSelect.role, { name: UI.attributeKindSelect.name }),
  ).toBeVisible();
  // Expanded row shows Kind + Key agents see only (no second Value input)
  await expect(
    firstRow.getByRole(UI.attributeExpandedValueInput.role, {
      name: UI.attributeExpandedValueInput.name,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    firstRow.getByRole(UI.attributeValueInput('Target audience').role, {
      name: UI.attributeValueInput('Target audience').name,
      exact: true,
    }),
  ).toHaveValue('Retail investors');

  await modal.getByRole(audienceMenu.role, { name: audienceMenu.name }).click();
  await page
    .getByRole(UI.attributeCollapseMenuItem.role, { name: UI.attributeCollapseMenuItem.name })
    .click();
  await expect(firstRow).toHaveAttribute('data-expanded', 'false');
  await expect(modal.getByText('target-audience')).toHaveCount(0);

  // Move down, Duplicate, soft Remove + Undo
  await modal.getByRole(audienceMenu.role, { name: audienceMenu.name }).click();
  await page.getByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }).click();

  await modal.getByRole(audienceMenu.role, { name: audienceMenu.name }).click();
  await page
    .getByRole(UI.attributeDuplicateMenuItem.role, { name: UI.attributeDuplicateMenuItem.name })
    .click();
  await expect(modal.getByTestId(TID.attributeRow)).toHaveCount(4);

  const copyMenu = UI.attributeRowMenu('Target audience copy');
  await modal.getByRole(copyMenu.role, { name: copyMenu.name }).click();
  await page
    .getByRole(UI.attributeRemoveMenuItem.role, { name: UI.attributeRemoveMenuItem.name })
    .click();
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
  await expect(modal.getByText('No changes')).toBeVisible();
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

  // (i) InfoTip opens Popover with exact copy and closes on Escape
  await page
    .getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    })
    .click();
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toHaveCount(0);

  // 4 active series/episode fields (1 series + 3 episode) -> Show 1 more / Show less
  // (exact: 'Show 1 more' must not match a step's 'Show 1 more in Script')
  const showMore = UI.showMoreFieldsButton(1);
  await page.getByRole(showMore.role, { name: showMore.name, exact: true }).click();
  await expect(
    page.getByRole(UI.showLessFieldsButton.role, {
      name: UI.showLessFieldsButton.name,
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
  await filledBy.click();
  const filledByListbox = page.getByRole('listbox');
  await expect(filledByListbox.getByRole('option')).toHaveText(['You', 'Agent']);
  await page.keyboard.press('Escape');
  await expect(filledByListbox).toHaveCount(0);

  const coreThesisChip = UI.presetSuggestionChip('Core thesis');
  await modal.getByRole(coreThesisChip.role, { name: coreThesisChip.name, exact: true }).click();
  await modal.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }).click();
  await expect(
    page
      .getByTestId(TID.toastItem)
      .filter({ hasText: 'Series and episode fields saved. New series and episodes ask for them.' })
      .last(),
  ).toBeVisible();

  const stored = await channelsApi.get(channel.id);
  expect(stored.fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'core-thesis', level: 'series', removed: false }),
  );
});
