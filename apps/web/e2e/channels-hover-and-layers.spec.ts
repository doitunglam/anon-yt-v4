import { TID, UI } from '../src/shared/ui/test-ids.js';
import { channelCard, openChannelDetail, outputItem } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Web e2e (docs/testing-guide.md §6) for REQ-channel-027: hover feedback, focus rings,
 * IconAction tooltips, HoverCard previews, Popover details, and Collapse toggles on
 * `/channels` and `/channels/$channelId`.
 */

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

test('[REQ-channel-027.S2] HoverCard previews full truncated description on hover and closes on Esc', async ({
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
  const descTrigger = card.getByTestId(TID.channelCardDescription);
  await expect(descTrigger).toBeVisible();

  await descTrigger.hover();
  const preview = page.getByTestId(TID.channelCardPreview);
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('long-horizon equity cycles');

  await preview.hover();
  await expect(preview).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
});

test('[REQ-channel-027.S3] IconAction tooltips and BadgeButton hover feedback on /channels/$channelId', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Tooltip Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });

  await openChannelDetail(page, created.id, 'Tooltip Channel');

  const colorToggle = page.getByRole(UI.colorSchemeToggle.role, {
    name: UI.colorSchemeToggle.name,
  });
  await colorToggle.hover();
  const tooltip = page.getByRole(UI.tooltipPopup.role);
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(UI.colorSchemeToggle.name);
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  const row = outputItem(page, 'Series plan');
  const approverBtn = row.getByTestId(TID.outputApproverButton);
  const restBadge = await approverBtn.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return { cursor: cs.cursor, backgroundColor: cs.backgroundColor };
  });
  await approverBtn.hover();
  await expect
    .poll(async () => {
      const hovered = await approverBtn.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return { cursor: cs.cursor, backgroundColor: cs.backgroundColor };
      });
      return hovered.cursor === 'pointer' && hovered.backgroundColor !== restBadge.backgroundColor;
    })
    .toBe(true);
});

test('[REQ-channel-027.S4] Popover layers open for output details and custom-field levels and return focus on Esc', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Popover Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });
  await channelsApi.setFieldDefinitions(created.id, 'channel', [
    { label: 'Tone', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
  ]);

  await openChannelDetail(page, created.id, 'Popover Channel');

  const detailsBtn = page.getByRole(UI.outputDetailsButton('Series plan').role, {
    name: UI.outputDetailsButton('Series plan').name,
  });
  await detailsBtn.click();
  const detailsPopover = page.getByTestId(TID.outputDetailsPopover);
  await expect(detailsPopover).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detailsPopover).toBeHidden();
  await expect(detailsBtn).toBeFocused();

  const levelBtn = page.getByRole(UI.customFieldLevelButton('Channel', 1).role, {
    name: UI.customFieldLevelButton('Channel', 1).name,
  });
  await levelBtn.click();
  const levelPopover = page.getByTestId(TID.customFieldLevelPopover);
  await expect(levelPopover).toBeVisible();
  await expect(levelPopover).toContainText('Tone');
  await page.keyboard.press('Escape');
  await expect(levelPopover).toBeHidden();
  await expect(levelBtn).toBeFocused();
});

test('[REQ-channel-027.S5] Collapse toggles hide extra summary rows and custom fields behind Show N more', async ({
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
  const savedDefs = await channelsApi.setFieldDefinitions(created.id, 'channel', [
    { label: 'Tone', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
    { label: 'Cadence', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
    { label: 'Audience', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
    { label: 'Horizon', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
    { label: 'Disclaimer', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
  ]);
  const values: Record<string, string> = {};
  for (const def of savedDefs.fieldDefinitions) {
    if (def.level === 'channel' && !def.removed) values[def.key] = `Val ${def.label}`;
  }
  await channelsApi.setFieldValues(created.id, values);

  await openChannelDetail(page, created.id, 'Collapse Channel');

  const showMoreSummary = page.getByRole(UI.showMoreSummaryButton(2).role, {
    name: UI.showMoreSummaryButton(2).name,
  });
  await expect(showMoreSummary).toBeVisible();
  await showMoreSummary.click();
  await expect(
    page.getByRole(UI.showLessFieldsButton.role, { name: UI.showLessFieldsButton.name }),
  ).toBeVisible();

  await page
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  const modal = page.getByRole(UI.customFieldsModal.role, { name: UI.customFieldsModal.name });
  const showMoreFields = modal.getByRole(UI.showMoreFieldsButton(2).role, {
    name: UI.showMoreFieldsButton(2).name,
  });
  await expect(showMoreFields).toBeVisible();
  await showMoreFields.click();
  await expect(
    modal
      .getByTestId(TID.customFieldRow)
      .filter({
        has: page.getByRole(UI.removeFieldButton.role, { name: UI.removeFieldButton.name }),
      }),
  ).toHaveCount(5);
});
