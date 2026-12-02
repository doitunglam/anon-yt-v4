import { TID, UI } from '../src/shared/ui/test-ids.js';
import { channelCard, clearToasts, openChannelDetail, newestToast } from './support/app.js';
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
  await expect(
    page.getByRole(UI.newChannelHeading.role, { name: UI.newChannelHeading.name }),
  ).toBeVisible();

  await page
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Macro Watch');
  await page
    .getByRole(UI.channelNicheSelect.role, { name: UI.channelNicheSelect.name })
    .selectOption('finance');
  await page
    .getByRole(UI.channelDescriptionInput.role, { name: UI.channelDescriptionInput.name })
    .fill('Macro data explainers.');
  const created = newestToast(page, 'Channel created');
  await page.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name }).click();

  // The create confirms with a toast and opens the new channel's detail page.
  await expect(created.last()).toBeVisible();
  const macroHeading = UI.channelDetailHeading('Macro Watch');
  await expect(
    page.getByRole(macroHeading.role, { level: 1, name: macroHeading.name }),
  ).toBeVisible();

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
  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();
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
  const firstCreate = newestToast(page, 'Channel created');
  await page
    .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
    .fill('Anon Analyst');
  await page
    .getByRole(UI.channelNicheSelect.role, { name: UI.channelNicheSelect.name })
    .selectOption('finance');
  await page
    .getByRole(UI.channelDescriptionInput.role, { name: UI.channelDescriptionInput.name })
    .fill('Plain-English breakdowns of public filings.');
  await page.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name }).click();
  await expect(firstCreate.last()).toBeVisible();
  await clearToasts(page);

  // A custom channel: no preset, so the plan is refused with `No outputs` and nothing gates itself.
  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();
  await page.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }).fill('Lab');
  await page
    .getByRole(UI.channelNicheSelect.role, { name: UI.channelNicheSelect.name })
    .selectOption('custom');
  await page.getByRole(UI.createChannelButton.role, { name: UI.createChannelButton.name }).click();
  await expect(firstCreate.last()).toBeVisible();
  await clearToasts(page);

  await page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).click();

  const finance = channelCard(page, 'Anon Analyst');
  await expect(finance.getByText('finance', { exact: true })).toBeVisible();
  await expect(finance.getByTestId(TID.entityStatusBadge)).toHaveText('Ready');
  await expect(finance.getByText('Idle', { exact: true })).toHaveCount(0);
  // The card's meta spans carry no whitespace between them, so the four facts are read as one run.
  await expect(finance.getByTestId(TID.channelCardMeta)).toHaveText(
    /^14 outputs\s*5 owner gates\s*8 fields\s*English$/,
  );
  await expect(finance).toContainText('Plain-English breakdowns of public filings.');

  const custom = channelCard(page, 'Lab');
  await expect(custom.getByText('custom', { exact: true })).toBeVisible();
  const customBadge = custom.getByTestId(TID.entityStatusBadge);
  await expect(customBadge).toHaveText('Setup');
  await expect(custom.getByText('Ready', { exact: true })).toHaveCount(0);
  await expect(custom.getByText('Idle', { exact: true })).toHaveCount(0);
  await customBadge.click();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toHaveText('No outputs');
  await page.keyboard.press('Escape');
  await expect(custom.getByTestId(TID.channelCardMeta)).toHaveText(
    /^0 outputs\s*Full vibe\s*4 fields\s*English$/,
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
  const selectFinance = UI.channelCardSelectButton('Anon Analyst');
  await finance.getByRole(selectFinance.role, { name: selectFinance.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${financeId}$`));
  await openChannelDetail(page, String(financeId), 'Anon Analyst');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    UI.outputPlanSectionHeading.name,
    UI.customFieldsSectionHeading.name,
    UI.descriptionSectionHeading.name,
  ]);
  await expect(page.getByTestId(TID.activityZone)).toHaveCount(0);
  await expect(page.getByText('Nothing in production')).toHaveCount(0);
  await expect(page.getByTestId(TID.channelHeaderMeta)).toHaveText('English · 14 outputs');
});
