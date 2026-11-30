import { customFieldsCard, descriptionCard } from './support/app.js';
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
  await expect(page.getByRole('heading', { level: 1, name: 'Anon Analyst' })).toBeVisible();

  // A channel-level field is filled by the owner only: the select offers no `AI` option.
  const filledBy = page.getByLabel('Filled by');
  await expect(filledBy.locator('option')).toHaveText(['Owner']);
  // Series-level fields may be filled by the agent.
  await page.getByRole('tab', { name: 'Series' }).click();
  await expect(page.getByLabel('Filled by').locator('option')).toHaveText(['Owner', 'AI']);
  await page.getByRole('tab', { name: 'Channel' }).click();
  await expect(filledBy.locator('option')).toHaveText(['Owner']);

  // Define `Disclaimer Tagline` and save it.
  await page.getByLabel('Field label').fill('Disclaimer Tagline');
  await page.getByRole('button', { name: 'Save fields' }).click();
  await expect(page.getByRole('status').getByText('Fields saved')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 1')).toBeVisible();

  // Fill its value in the Description & Channel Values editor.
  await page.getByLabel('Disclaimer Tagline', { exact: true }).fill('Not financial advice.');
  await page.getByRole('button', { name: 'Save description' }).click();
  await expect(page.getByRole('status').getByText('Saved')).toBeVisible();
  await expect(descriptionCard(page).locator('.channel-summary-box')).toHaveText(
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
  await customFieldsCard(page)
    .locator('.output-item')
    .filter({ hasText: 'Disclaimer Tagline' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(page.getByRole('status').getByText('Fields saved').last()).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 0')).toBeVisible();
  await expect(page.getByText('Removed fields (values preserved):')).toBeVisible();
  await expect(customFieldsCard(page).getByText('Disclaimer Tagline')).toBeVisible();
  await expect(page.getByLabel('Disclaimer Tagline', { exact: true })).toHaveCount(0);

  const removed = await channelsApi.get(channel.id);
  expect(removed.fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'disclaimer-tagline', removed: true }),
  );
  expect(await channelsApi.getFieldValues(channel.id)).toMatchObject({
    values: { 'disclaimer-tagline': 'Not financial advice.' },
  });

  // Restore it: it is active again and still shows the stored value.
  await customFieldsCard(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('status').getByText('Fields saved').last()).toBeVisible();
  await expect(customFieldsCard(page).getByText('Channel: 1')).toBeVisible();
  await expect(page.getByText('Removed fields (values preserved):')).toHaveCount(0);
  await expect(page.getByLabel('Disclaimer Tagline', { exact: true })).toHaveValue(
    'Not financial advice.',
  );
  await expect(descriptionCard(page).locator('.channel-summary-box')).toHaveText(
    'Disclaimer Tagline: Not financial advice.',
  );
  expect((await channelsApi.get(channel.id)).fieldDefinitions).toContainEqual(
    expect.objectContaining({ key: 'disclaimer-tagline', removed: false }),
  );

  // A four-sentence description is refused: the pending toast turns into an error that carries the
  // server's message, and nothing is saved.
  //
  // The server's own validation payload names the rule
  // (`Description must be lean (at most 3 sentences and 500 characters)` under `data.issues`),
  // while the toast shows the oRPC error's top-level message. The toast is therefore asserted on
  // that message, and the missing rule text is reported as a suspected defect rather than asserted
  // here (this backfill must not change production behaviour).
  const description = page.getByLabel(/Channel description/i);
  await description.fill('One. Two. Three. Four.');
  await page.getByRole('button', { name: 'Save description' }).click();
  const errorToast = page.getByRole('status').getByText(/^Save failed: /);
  await expect(errorToast).toHaveText('Save failed: Input validation failed');
  await expect(description).toHaveValue('One. Two. Three. Four.');
  expect((await channelsApi.get(channel.id)).description).toBe('Filings explained.');

  // The error toast stays until the owner dismisses it (an error never disappears on its own), and
  // dismissing it removes only that toast.
  const errorToastItem = page.locator('.toast--error').filter({ hasText: 'Save failed' });
  await expect(errorToastItem).toHaveCount(1);
  await errorToastItem.getByRole('button', { name: 'Dismiss notification' }).click();
  await expect(errorToastItem).toHaveCount(0);
});
