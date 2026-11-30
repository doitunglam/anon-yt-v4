import { channelCard, clearToasts, openChannelDetail } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 1 of the Channel test plan (specs/changes/channel/test-plan.md §2): the owner creates
 * both kinds of channel from the overview form, reads every readiness signal on the cards, and
 * opens a channel's detail page. This runs against the real API, worker, and web
 * (docs/testing-guide.md §6): the create goes through the NestJS API into Postgres, so the
 * readiness the cards show is the server's own plan validation.
 */
test('[REQ-channel-013.S2] owner creates a channel from the overview form', async ({
  page,
  channelsApi,
}) => {
  // The overview reads the whole channel list, so the journey starts from an empty one. Every test
  // holds the slot's database lock (`support/fixtures.ts`), so this cannot erase another test's data.
  await channelsApi.removeAll();
  await page.goto('/channels');
  await expect(page.getByRole('heading', { name: 'New channel' })).toBeVisible();

  await page.getByLabel('Name').fill('Macro Watch');
  await page.getByLabel('Niche').selectOption('finance');
  await page.getByLabel('Description').fill('Macro data explainers.');
  const created = page.getByRole('status').getByText('Channel created');
  await page.getByRole('button', { name: 'Create channel' }).click();

  // The create confirms with a toast and opens the new channel's detail page.
  await expect(created.last()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();

  // The same journey read back over HTTP: one finance channel with the 14-type preset plan.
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

  // Back on the overview the channel is listed by name.
  await page.getByRole('link', { name: 'Channels' }).click();
  await expect(channelCard(page, 'Macro Watch')).toBeVisible();
  await expect(page.getByText('No channels yet. Create one above to get started.')).toHaveCount(0);
});

test('[REQ-channel-013.S1] [REQ-channel-014.S1] overview shows each channel’s readiness and opens the layered detail cards', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.goto('/channels');
  await expect(page.getByText('No channels yet. Create one above to get started.')).toBeVisible();

  // A finance channel: the 14-type preset plan is valid and five steps still need the owner.
  const firstCreate = page.getByRole('status').getByText('Channel created');
  await page.getByLabel('Name').fill('Anon Analyst');
  await page.getByLabel('Niche').selectOption('finance');
  await page.getByLabel('Description').fill('Plain-English breakdowns of public filings.');
  await page.getByRole('button', { name: 'Create channel' }).click();
  await expect(firstCreate.last()).toBeVisible();
  await clearToasts(page);

  // A custom channel: no preset, so the plan is refused with `No outputs` and nothing gates itself.
  await page.getByRole('link', { name: 'Channels' }).click();
  await page.getByLabel('Name').fill('Lab');
  await page.getByLabel('Niche').selectOption('custom');
  await page.getByRole('button', { name: 'Create channel' }).click();
  await expect(firstCreate.last()).toBeVisible();
  await clearToasts(page);

  await page.getByRole('link', { name: 'Channels' }).click();

  const finance = channelCard(page, 'Anon Analyst');
  await expect(finance.getByText('finance', { exact: true })).toBeVisible();
  await expect(finance.getByText('Ready', { exact: true })).toBeVisible();
  await expect(finance.getByText('Idle', { exact: true })).toBeVisible();
  // The card's meta spans carry no whitespace between them, so the four facts are read as one run.
  await expect(finance.locator('.channel-card__meta')).toHaveText(
    /^14 outputs\s*5 owner gates\s*0 fields\s*English$/,
  );
  await expect(finance).toContainText('Plain-English breakdowns of public filings.');

  const custom = channelCard(page, 'Lab');
  await expect(custom.getByText('custom', { exact: true })).toBeVisible();
  await expect(custom.getByText('No outputs', { exact: true })).toBeVisible();
  await expect(custom.getByText('Ready', { exact: true })).toHaveCount(0);
  await expect(custom.getByText('Idle', { exact: true })).toBeVisible();
  await expect(custom.locator('.channel-card__meta')).toHaveText(
    /^0 outputs\s*Full vibe\s*0 fields\s*English$/,
  );

  // The same two summaries as the server reports them: the cards are not a local guess.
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

  // Opening the finance channel: the URL carries its id, and every layered card is rendered.
  const financeId = financeSummary?.id;
  await finance.getByRole('button', { name: 'Anon Analyst' }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${financeId}$`));
  await openChannelDetail(page, String(financeId), 'Anon Analyst');
  // The route also composes the Series section (`ChannelSeriesSection`) next to this page, so its
  // own heading is not part of the channel's layered cards (REQ-series-013, REQ-channel-014.M1).
  await expect(page.locator('h2:not(#channel-series-heading)')).toHaveText([
    'Now',
    'Outputs & Review Map',
    'Custom Fields',
    'Description & Channel Values',
  ]);
  await expect(page.getByText('Nothing in production')).toBeVisible();
  await expect(page.getByText('English · 14 outputs')).toBeVisible();
});
