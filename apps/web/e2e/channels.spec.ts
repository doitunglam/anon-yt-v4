import { expect, test } from './support/fixtures.js';

/**
 * REQ-channel-013.S2: the owner creates a channel from the New channel form; the new channel
 * appears in the list with a success toast. This runs against the real API, worker, and web
 * (docs/testing-guide.md §6), so the create goes through the NestJS API and Postgres — nothing
 * about the server's state transition is mocked.
 */
test('[REQ-channel-013.S2] owner creates a channel from the overview page', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();

  await page.goto('/channels');

  await expect(page.getByRole('heading', { name: 'New channel' })).toBeVisible();
  await expect(page.getByText('No channels yet. Create one above to get started.')).toBeVisible();

  await page.getByLabel('Name').fill('Macro Watch');
  await page.getByLabel('Niche').selectOption('finance');
  await page.getByLabel('Description').fill('Macro data explainers.');
  await page.getByRole('button', { name: 'Create channel' }).click();

  await expect(page.getByRole('status').getByText('Channel created')).toBeVisible();

  // A create opens the channel's detail page; the list then shows the channel by name.
  await expect(page.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();
  await page.getByRole('link', { name: 'Channels' }).click();
  await expect(page.getByRole('button', { name: 'Macro Watch' })).toBeVisible();
  await expect(page.getByText('No channels yet. Create one above to get started.')).toHaveCount(0);

  // The same journey read back over HTTP: one finance channel with the 14-type preset plan.
  const created = await channelsApi.list();
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({
    name: 'Macro Watch',
    niche: 'finance',
    description: 'Macro data explainers.',
    language: 'English',
    planValid: true,
  });
  expect(created[0]?.outputCount).toBe(14);
});
