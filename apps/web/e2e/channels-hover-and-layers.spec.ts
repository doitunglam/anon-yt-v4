import { TID, UI } from '../src/shared/ui/test-ids.js';
import { channelCard, openChannelDetail, outputItem, stepRow } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Web e2e (docs/testing-guide.md §6) for REQ-channel-027 and REQ-channel-035.S1: hover feedback,
 * focus rings, consequence tooltips, HoverCard previews, InfoTip Popover details, and Collapse
 * toggles on `/channels` and `/channels/$channelId`.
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
  await expect(tooltip).toHaveText('Switch light / dark');
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  const row = outputItem(page, 'Series plan');
  const dragHandle = row.getByRole(UI.dragOutputHandle('Series plan').role, {
    name: UI.dragOutputHandle('Series plan').name,
  });
  await dragHandle.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText(
    'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
  );
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  const actorChip = row.getByTestId(TID.actorChip);
  const restActor = await actorChip.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return {
      cursor: cs.cursor,
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderColor,
    };
  });
  await actorChip.hover();
  await expect
    .poll(async () => {
      const hovered = await actorChip.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return {
          cursor: cs.cursor,
          backgroundColor: cs.backgroundColor,
          borderColor: cs.borderColor,
        };
      });
      return (
        hovered.cursor === 'pointer' &&
        (hovered.backgroundColor !== restActor.backgroundColor ||
          hovered.borderColor !== restActor.borderColor)
      );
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
    {
      label: 'Tone',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Calm, plain-English financial tone.',
      givenTo: [],
    },
  ]);

  await openChannelDetail(page, created.id, 'Popover Channel');

  const fieldInfoBtn = page.getByRole(UI.profileFieldInfoButton('Tone').role, {
    name: UI.profileFieldInfoButton('Tone').name,
  });
  await expect(fieldInfoBtn).toBeVisible();
  await fieldInfoBtn.click();
  const fieldPopover = page.getByTestId(TID.infoTipPopover);
  await expect(fieldPopover).toBeVisible();
  await expect(fieldPopover).toContainText('Calm, plain-English financial tone.');
  await page.keyboard.press('Escape');
  await expect(fieldPopover).toBeHidden();
  await expect(fieldInfoBtn).toBeFocused();

  const planInfoBtn = page.getByRole(UI.productionPlanInfoButton.role, {
    name: UI.productionPlanInfoButton.name,
  });
  await planInfoBtn.click();
  const planPopover = page.getByTestId(TID.infoTipPopover);
  await expect(planPopover).toBeVisible();
  await expect(planPopover).toContainText(
    "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.",
  );
  await page.keyboard.press('Escape');
  await expect(planPopover).toBeHidden();
  await expect(planInfoBtn).toBeFocused();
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

  await openChannelDetail(page, created.id, 'Collapse Channel');

  // Finance preset seeds 3 channel fields (all shown directly in profile header, never collapsed)
  await expect(page.getByTestId(TID.profileFieldItem)).toHaveCount(3);

  // Finance preset seeds 5 series/episode fields (2 series + 3 episode) -> 3 visible + Show 2 more
  // exact: 'Show 2 more' must not match the Production plan's 'Show 2 more in Assembly'
  const showMoreFields = page.getByRole(UI.showMoreFieldsButton(2).role, {
    name: UI.showMoreFieldsButton(2).name,
    exact: true,
  });
  await expect(showMoreFields).toBeVisible();
  await showMoreFields.click();
  await expect(
    page.getByRole(UI.showLessFieldsButton.role, {
      name: UI.showLessFieldsButton.name,
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText('Key Numbers')).toBeVisible();
});

test('[REQ-channel-035.S1] [UIC-H4] consequence tooltips and InfoTip triggers open on hover and focus and stay inside viewport', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Explain Ladder Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });

  await openChannelDetail(page, created.id, 'Explain Ladder Channel');
  const viewport = page.viewportSize()!;
  const tooltip = page.getByRole(UI.tooltipPopup.role);

  const checks = [
    {
      locator: page.getByRole(UI.colorSchemeToggle.role, { name: UI.colorSchemeToggle.name }),
      label: UI.colorSchemeToggle.name,
      expected: 'Switch light / dark',
    },
    {
      locator: page.getByRole(UI.moreChannelActionsButton.role, {
        name: UI.moreChannelActionsButton.name,
      }),
      label: UI.moreChannelActionsButton.name,
      expected: 'More actions',
    },
    {
      locator: outputItem(page, 'Series plan').getByRole(UI.dragOutputHandle('Series plan').role, {
        name: UI.dragOutputHandle('Series plan').name,
      }),
      label: UI.dragOutputHandle('Series plan').name,
      expected:
        'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
    },
    {
      locator: outputItem(page, 'Script').getByTestId(TID.actorChip),
      label: 'You',
      expected: 'You sign off on this output. Click to let an agent sign off instead.',
    },
    {
      locator: outputItem(page, 'Clippings').getByTestId(TID.actorChip),
      label: 'Agent',
      expected: 'An agent signs off on this output. Click to sign off yourself.',
    },
    {
      locator: stepRow(page, 'script').getByText('Pause for me', { exact: true }),
      label: 'Pause for me',
      expected: 'When Script is done, the episode waits until you approve its outputs.',
    },
    {
      locator: stepRow(page, 'script').getByText('Keep going', { exact: true }),
      label: 'Keep going',
      expected: 'Material starts as soon as Script passes its checks.',
    },
    {
      locator: stepRow(page, 'assembly').getByText('Keep going', { exact: true }),
      label: 'Keep going',
      expected: 'The episode finishes without your final review.',
    },
    {
      locator: page.getByText('AI repairs it', { exact: true }),
      label: 'AI repairs it',
      expected:
        'An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails.',
    },
    {
      locator: page.getByText('I fix it', { exact: true }),
      label: 'I fix it',
      expected: 'The episode stops and waits for you to fix the output by hand.',
    },
  ];

  for (const item of checks) {
    await item.locator.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText(item.expected);
    expect(item.expected).not.toBe(item.label);
    const box = await tooltip.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
  }

  // InfoTip popovers for Production plan and Asked for each series and episode
  const planInfo = page.getByRole(UI.productionPlanInfoButton.role, {
    name: UI.productionPlanInfoButton.name,
  });
  await planInfo.click();
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.",
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toBeHidden();
  await expect(planInfo).toBeFocused();

  const laterInfo = page.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
    name: UI.seriesEpisodeFieldsInfoButton.name,
  });
  await laterInfo.click();
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toBeHidden();
  await expect(laterInfo).toBeFocused();
});

test('[REQ-channel-035.S4] on touch, commit controls explain through their toast and the drag handle explains through long-press', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Touch Explain Channel',
    niche: 'finance',
    language: 'English',
    description: 'Verifies touch explanation ladder.',
  });

  const touchContext = await browser.newContext({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true,
  });
  const touchPage = await touchContext.newPage();

  try {
    await openChannelDetail(touchPage, created.id, 'Touch Explain Channel');
    const toastContaining = (text: string) =>
      touchPage.getByTestId(TID.toastItem).filter({ hasText: text }).last();

    // 1. Tap Keep going on script -> commits and settles exact consequence toast
    await stepRow(touchPage, 'script').getByText('Keep going', { exact: true }).tap();
    await expect(toastContaining('Episodes no longer wait after Script')).toBeVisible();

    // 2. Tap I fix it -> commits and settles exact consequence toast
    await touchPage.getByText('I fix it', { exact: true }).tap();
    await expect(toastContaining('Failed outputs now wait for you')).toBeVisible();

    // 3. Tap Script actor chip -> commits and settles exact consequence toast
    const scriptActorChip = outputItem(touchPage, 'Script').getByTestId(TID.actorChip);
    await scriptActorChip.tap();
    await expect(
      touchPage
        .getByTestId(TID.toastItem)
        .filter({ hasText: /(You now sign off on Script|An agent now signs off on Script)/ })
        .last(),
    ).toBeVisible();

    // 4. Long-press Series plan drag handle without moving -> tooltip opens and plan order unchanged
    const beforeOrder = (await channelsApi.get(created.id)).outputPlan.types.map((t) => t.id);
    const dragHandle = outputItem(touchPage, 'Series plan').getByRole(
      UI.dragOutputHandle('Series plan').role,
      { name: UI.dragOutputHandle('Series plan').name },
    );
    await dragHandle.scrollIntoViewIfNeeded();
    const box = await dragHandle.boundingBox();
    expect(box).not.toBeNull();
    const cx = Math.round(box!.x + box!.width / 2);
    const cy = Math.round(box!.y + box!.height / 2);

    const cdp = await touchContext.newCDPSession(touchPage);
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: cx, y: cy, id: 1 }],
      });
      await touchPage.waitForTimeout(500);
      const tooltip = touchPage.getByRole(UI.tooltipPopup.role);
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toHaveText(
        'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
      );
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    } finally {
      await cdp.detach();
    }

    const afterOrder = (await channelsApi.get(created.id)).outputPlan.types.map((t) => t.id);
    expect(afterOrder).toEqual(beforeOrder);
  } finally {
    await touchContext.close();
  }
});
