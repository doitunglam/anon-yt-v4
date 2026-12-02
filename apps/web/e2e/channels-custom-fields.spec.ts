import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  customFieldsCard,
  descriptionCard,
  newestToast,
  openEditChannelModal,
  toastMessage,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 3 of the Channel test plan (specs/changes/channel/test-plan.md §2): the owner defines a
 * channel-level custom field, fills its value, soft-removes it (the value survives), restores it,
 * and is refused a description that is not lean. All of it runs against the real API and Postgres,
 * so the preserved value is read back from the server, not from the page's own state.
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

  await page.goto(`/channels/${channel.id}`);
  const detailHeading = UI.channelDetailHeading('Anon Analyst');
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  await page
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  const modal = page.getByRole(UI.customFieldsModal.role, { name: UI.customFieldsModal.name });
  await expect(modal).toBeVisible();

  // A channel-level field is filled by the owner only: the select offers no `AI` option.
  const filledBy = modal.getByRole(UI.fieldFilledBySelect.role, {
    name: UI.fieldFilledBySelect.name,
  });
  await expect(filledBy.getByRole('option', { includeHidden: true })).toHaveText(['Owner']);
  // Series-level fields may be filled by the agent.
  const seriesTab = UI.customFieldLevelTab('Series');
  await modal.getByRole(seriesTab.role, { name: seriesTab.name }).click();
  await expect(filledBy.getByRole('option', { includeHidden: true })).toHaveText(['Owner', 'AI']);
  const channelTab = UI.customFieldLevelTab('Channel');
  await modal.getByRole(channelTab.role, { name: channelTab.name }).click();
  await expect(filledBy.getByRole('option', { includeHidden: true })).toHaveText(['Owner']);

  // Define `Sponsor Line` and save it.
  await modal
    .getByRole(UI.fieldLabelInput.role, { name: UI.fieldLabelInput.name })
    .fill('Sponsor Line');
  await modal.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }).click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 4')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  // Fill its value in the Edit channel Modal.
  const editModal = await openEditChannelModal(page);
  const sponsorLineInput = UI.channelCustomFieldInput('Sponsor Line');
  await editModal
    .getByRole(sponsorLineInput.role, { name: sponsorLineInput.name, exact: true })
    .fill('Not financial advice.');
  await editModal
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(toastMessage(page, 'Saved')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editModal).toHaveCount(0);
  await expect(descriptionCard(page).getByTestId(TID.channelSummaryBox)).toHaveText(
    'Sponsor Line: Not financial advice.',
  );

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
  expect(stored.channelFieldValues).toEqual({ 'sponsor-line': 'Not financial advice.' });

  // Soft-remove it: it leaves the active list, its value is preserved.
  await page
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  await expect(modal).toBeVisible();
  const showMoreFields = UI.showMoreFieldsButton(1);
  await modal.getByRole(showMoreFields.role, { name: showMoreFields.name }).click();
  await modal
    .getByTestId(TID.customFieldRow)
    .filter({ hasText: 'Sponsor Line' })
    .getByRole(UI.removeFieldButton.role, { name: UI.removeFieldButton.name })
    .click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 3')).toBeVisible();
  await expect(
    modal.getByRole('heading', { name: 'Removed fields', level: 3, exact: true }),
  ).toBeVisible();
  await expect(modal.getByText('Sponsor Line')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  const removedEditModal = await openEditChannelModal(page);
  await expect(
    removedEditModal.getByRole(sponsorLineInput.role, {
      name: sponsorLineInput.name,
      exact: true,
    }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(removedEditModal).toHaveCount(0);

  const removed = await channelsApi.get(channel.id);
  expect(removed.fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'sponsor-line', removed: true }),
  );
  expect(await channelsApi.getFieldValues(channel.id)).toMatchObject({
    values: { 'sponsor-line': 'Not financial advice.' },
  });

  // Restore it: it is active again and still shows the stored value.
  await page
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  await expect(modal).toBeVisible();
  await modal.getByRole(UI.restoreFieldButton.role, { name: UI.restoreFieldButton.name }).click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 4')).toBeVisible();
  await expect(
    modal.getByRole('heading', { name: 'Removed fields', level: 3, exact: true }),
  ).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  await expect(descriptionCard(page).getByTestId(TID.channelSummaryBox)).toHaveText(
    'Sponsor Line: Not financial advice.',
  );
  expect((await channelsApi.get(channel.id)).fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'sponsor-line', removed: false }),
  );

  // A four-sentence description is refused: the pending toast turns into an error that carries the
  // server's reason, and nothing is saved.
  const editModal2 = await openEditChannelModal(page);
  await expect(
    editModal2.getByRole(sponsorLineInput.role, { name: sponsorLineInput.name, exact: true }),
  ).toHaveValue('Not financial advice.');
  const description = editModal2.getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
  });
  await description.fill('One. Two. Three. Four.');
  await editModal2
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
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

  // The error toast stays until the owner dismisses it (an error never disappears on its own), and
  // dismissing it removes only that toast.
  const errorToastItem = page.getByTestId(TID.toastItem).filter({ hasText: 'Save failed' });
  await expect(errorToastItem).toHaveCount(1);
  await expect(errorToastItem).toHaveAttribute('data-status', 'error');
  await errorToastItem
    .getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name })
    .click();
  await expect(errorToastItem).toHaveCount(0);
});
