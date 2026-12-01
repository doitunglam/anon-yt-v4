import { TID, UI } from '../src/shared/ui/test-ids.js';
import { customFieldsCard, descriptionCard, newestToast, toastMessage } from './support/app.js';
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

  // Define `Disclaimer Tagline` and save it.
  await modal
    .getByRole(UI.fieldLabelInput.role, { name: UI.fieldLabelInput.name })
    .fill('Disclaimer Tagline');
  await modal.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }).click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 1')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  // Fill its value in the Description & Channel Values editor.
  const taglineInput = UI.channelCustomFieldInput('Disclaimer Tagline');
  await page
    .getByRole(taglineInput.role, { name: taglineInput.name, exact: true })
    .fill('Not financial advice.');
  await page
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(toastMessage(page, 'Saved')).toBeVisible();
  await expect(descriptionCard(page).getByTestId(TID.channelSummaryBox)).toHaveText(
    'Disclaimer Tagline: Not financial advice.',
  );

  const stored = await channelsApi.get(channel.id);
  expect(stored.fieldDefinitions).toContainEqual(
    expect.objectContaining({
      key: 'disclaimer-tagline',
      label: 'Disclaimer Tagline',
      level: 'channel',
      kind: 'text',
      filledBy: 'owner',
      removed: false,
    }),
  );
  expect(stored.channelFieldValues).toEqual({ 'disclaimer-tagline': 'Not financial advice.' });

  // Soft-remove it: it leaves the active list, its value is preserved.
  await page
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  await expect(modal).toBeVisible();
  await modal
    .getByTestId(TID.customFieldRow)
    .filter({ hasText: 'Disclaimer Tagline' })
    .getByRole(UI.removeFieldButton.role, { name: UI.removeFieldButton.name })
    .click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 0')).toBeVisible();
  await expect(modal.getByText('Removed fields (values preserved):')).toBeVisible();
  await expect(modal.getByText('Disclaimer Tagline')).toBeVisible();
  await expect(
    page.getByRole(taglineInput.role, { name: taglineInput.name, exact: true }),
  ).toHaveCount(0);

  const removed = await channelsApi.get(channel.id);
  expect(removed.fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'disclaimer-tagline', removed: true }),
  );
  expect(await channelsApi.getFieldValues(channel.id)).toMatchObject({
    values: { 'disclaimer-tagline': 'Not financial advice.' },
  });

  // Restore it: it is active again and still shows the stored value.
  await modal.getByRole(UI.restoreFieldButton.role, { name: UI.restoreFieldButton.name }).click();
  await expect(newestToast(page, 'Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 1')).toBeVisible();
  await expect(modal.getByText('Removed fields (values preserved):')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  await expect(
    page.getByRole(taglineInput.role, { name: taglineInput.name, exact: true }),
  ).toHaveValue('Not financial advice.');
  await expect(descriptionCard(page).getByTestId(TID.channelSummaryBox)).toHaveText(
    'Disclaimer Tagline: Not financial advice.',
  );
  expect((await channelsApi.get(channel.id)).fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'disclaimer-tagline', removed: false }),
  );

  // A four-sentence description is refused: the pending toast turns into an error that carries the
  // server's reason, and nothing is saved.
  const description = page.getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
  });
  await description.fill('One. Two. Three. Four.');
  await page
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
