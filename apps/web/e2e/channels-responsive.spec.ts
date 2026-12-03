import type { Page, Route } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import { expect, test } from './support/fixtures.js';

/**
 * Web e2e layer (docs/testing-guide.md §6) for REQ-channel-026: responsive layout, mobile
 * navigation drawer, full-screen editor modals, 44px touch targets, toast `data-status`
 * attributes, and automated UI checklist assertions using only predefined registry identities
 * (`specs/changes/channel/ui-ids.md` / `apps/web/src/shared/ui/test-ids.ts`).
 */

const LONG_UNBROKEN_NAME = `${'LongChannelName'.repeat(7)}123456789012345`; // 120 chars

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

test('[REQ-channel-026.S1] zero horizontal overflow at 320px on /channels and /channels/:id including 120-char channel name', async ({
  page,
  channelsApi,
}) => {
  const normalChannel = await channelsApi.create({
    name: 'Responsive Finance',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });
  const longChannel = await channelsApi.create({
    name: LONG_UNBROKEN_NAME,
    niche: 'finance',
    description: 'Long unbroken title overflow check.',
  });

  await page.setViewportSize({ width: 320, height: 640 });

  await page.goto('/channels');
  await expect(
    page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
  ).toBeVisible();
  await expect(page.getByTestId(TID.channelCard).first()).toBeVisible();
  await expectNoHorizontalOverflow(page, '/channels at 320x640');

  await page.goto(`/channels/${normalChannel.id}`);
  const normalHeading = UI.channelDetailHeading(normalChannel.name);
  await expect(
    page.getByRole(normalHeading.role, { level: 1, name: normalHeading.name }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, `/channels/${normalChannel.id} at 320x640`);

  await page.goto(`/channels/${longChannel.id}`);
  const longHeading = UI.channelDetailHeading(longChannel.name);
  await expect(
    page.getByRole(longHeading.role, { level: 1, name: longHeading.name }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, `/channels/${longChannel.id} (120-char name) at 320x640`);
});

test('[REQ-channel-026.S2] mobile navigation collapses behind burger below 768px and closes on selection', async ({
  page,
}) => {
  const burger = page.getByRole(UI.navToggleBurger.role, { name: UI.navToggleBurger.name });
  const navbar = page.getByTestId(TID.appNavbar);
  const channelsLink = page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name });

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/channels');

  await expect(burger).toBeVisible();
  await expect(navbar).not.toBeVisible();

  await burger.click();
  await expect(navbar).toBeVisible();
  await expect(channelsLink).toBeVisible();

  await channelsLink.click();
  await expect(navbar).not.toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(navbar).toBeVisible();
  await expect(burger).not.toBeVisible();
});

test('[REQ-channel-026.S3] Add output and Custom Fields dialogs render full-screen below 768px and non-fullscreen at 1440px', async ({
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
  const mobileAddBox = await addOutputDialog.boundingBox();
  expect(mobileAddBox).not.toBeNull();
  expect(mobileAddBox!.width).toBeGreaterThanOrEqual(373);
  expect(mobileAddBox!.height).toBeGreaterThanOrEqual(665);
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
  const mobileFieldsBox = await seriesFieldsDialog.boundingBox();
  expect(mobileFieldsBox).not.toBeNull();
  expect(mobileFieldsBox!.width).toBeGreaterThanOrEqual(373);
  expect(mobileFieldsBox!.height).toBeGreaterThanOrEqual(665);
  await page.keyboard.press('Escape');
  await expect(seriesFieldsDialog).not.toBeVisible();

  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  const editChannelDialog = page.getByRole(UI.editChannelModal.role, {
    name: UI.editChannelModal.name,
  });
  await expect(editChannelDialog).toBeVisible();
  const mobileEditBox = await editChannelDialog.boundingBox();
  expect(mobileEditBox).not.toBeNull();
  expect(mobileEditBox!.width).toBeGreaterThanOrEqual(373);
  expect(mobileEditBox!.height).toBeGreaterThanOrEqual(665);
  await page.keyboard.press('Escape');
  await expect(editChannelDialog).not.toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }).click();
  await expect(addOutputDialog).toBeVisible();
  const desktopAddBox = await addOutputDialog.boundingBox();
  expect(desktopAddBox).not.toBeNull();
  expect(desktopAddBox!.width).toBeLessThan(1440);
  expect(desktopAddBox!.height).toBeLessThan(900);
  await page.keyboard.press('Escape');

  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  await expect(seriesFieldsDialog).toBeVisible();
  const desktopFieldsBox = await seriesFieldsDialog.boundingBox();
  expect(desktopFieldsBox).not.toBeNull();
  expect(desktopFieldsBox!.width).toBeLessThan(1440);
  expect(desktopFieldsBox!.height).toBeLessThan(900);
  await page.keyboard.press('Escape');

  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  await expect(editChannelDialog).toBeVisible();
  const desktopEditBox = await editChannelDialog.boundingBox();
  expect(desktopEditBox).not.toBeNull();
  expect(desktopEditBox!.width).toBeLessThan(1440);
  expect(desktopEditBox!.height).toBeLessThan(900);
});

/**
 * Control scope for REQ-channel-026.S4:
 * Every visible interactive control with ARIA role `button`, `link`, `combobox`, or `textbox`
 * rendered on `/channels` and `/channels/:id` at `375×667` (covering `UI.navToggleBurger`,
 * `UI.navBrandLink`, `UI.newChannelButton`, `UI.channelCardSelectButton`, `UI.editChannelButton`,
 * `UI.moreChannelActionsButton`, `UI.addOutputButton`, `UI.editSeriesEpisodeFieldsButton`,
 * `UI.dragOutputHandle`, `UI.outputActionsMenu`, `TID.actorChip`, and `UI.saveChannelChangesButton`).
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

test('[REQ-channel-026.S4] all visible interactive controls at 375px have bounding box height >= 44px', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Touch Targets Channel',
    niche: 'finance',
    description: 'Mobile touch target verification.',
  });

  await page.setViewportSize({ width: 375, height: 667 });

  await page.goto('/channels');
  await expect(
    page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
  ).toBeVisible();
  await expect(
    page.getByRole(UI.navToggleBurger.role, { name: UI.navToggleBurger.name }),
  ).toBeVisible();
  await expectTouchTargetsAtLeast44px(page, '/channels');

  await page.goto(`/channels/${channel.id}`);
  const heading = UI.channelDetailHeading(channel.name);
  await expect(page.getByRole(heading.role, { level: 1, name: heading.name })).toBeVisible();
  await expectTouchTargetsAtLeast44px(page, `/channels/${channel.id}`);
});

test('[REQ-channel-026.S5] real write exposes toast-item data-status pending then success, and failing write exposes error', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Toast Data Status',
    niche: 'finance',
    description: 'Toast status attribute verification.',
  });

  await page.goto(`/channels/${channel.id}`);
  const heading = UI.channelDetailHeading(channel.name);
  await expect(page.getByRole(heading.role, { level: 1, name: heading.name })).toBeVisible();

  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holdRoute = async (route: Route): Promise<void> => {
    await held;
    await route.continue();
  };

  await page.route(`**/channels/${channel.id}/review-map/**`, holdRoute);
  const keepGoing = UI.stepGateRadio('Keep going');
  const scriptStep = page.getByTestId(TID.stepTimelineItem('script'));
  try {
    await expect(scriptStep.getByRole(keepGoing.role, { name: keepGoing.name })).toBeAttached();
    await scriptStep.getByText(keepGoing.name, { exact: true }).click();
    const region = page.getByRole(UI.toastRegion.role);
    const toast = region.getByTestId(TID.toastItem).last();
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute('data-status', 'pending');

    release();
    await expect(toast).toHaveAttribute('data-status', 'success');
  } finally {
    release();
    await page.unroute(`**/channels/${channel.id}/review-map/**`, holdRoute);
  }

  const failRoute = async (route: Route): Promise<void> => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Simulated server failure' }),
    });
  };
  await page.route(`**/channels/${channel.id}/review-map/**`, failRoute);
  try {
    const topicStep = page.getByTestId(TID.stepTimelineItem('topic'));
    await expect(topicStep.getByRole(keepGoing.role, { name: keepGoing.name })).toBeAttached();
    await topicStep.getByText(keepGoing.name, { exact: true }).click();
    const errorToast = page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem).last();
    await expect(errorToast).toBeVisible();
    await expect(errorToast).toHaveAttribute('data-status', 'error');
  } finally {
    await page.unroute(`**/channels/${channel.id}/review-map/**`, failRoute);
  }
});

test('[REQ-channel-026.S6] channel routes pass automatable UI checklist items across viewports and colour schemes', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Checklist Audit',
    niche: 'finance',
    description: 'Automated checklist verification.',
  });

  const viewports = [
    { width: 320, height: 640 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ];
  const schemes: Array<'light' | 'dark'> = ['light', 'dark'];

  for (const colorScheme of schemes) {
    await page.emulateMedia({ colorScheme });
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);

      for (const route of ['/channels', `/channels/${channel.id}`]) {
        await page.goto(route);
        const h1s = page.getByRole('heading', { level: 1 });
        await expect(h1s.first()).toBeVisible();
        await expect(h1s).toHaveCount(1);

        await expectNoHorizontalOverflow(
          page,
          `${route} (${viewport.width}x${viewport.height}, ${colorScheme})`,
        );

        const buttons = page.getByRole('button');
        const buttonCount = await buttons.count();
        for (let i = 0; i < buttonCount; i += 1) {
          const btn = buttons.nth(i);
          if (!(await btn.isVisible())) continue;
          const accessibleName = await btn.evaluate((el) => {
            const aria = el.getAttribute('aria-label')?.trim() ?? '';
            const text = el.textContent?.trim() ?? '';
            return aria || text;
          });
          expect(
            accessibleName.length,
            `${route} (${viewport.width}x${viewport.height}): button#${i} must have an accessible name`,
          ).toBeGreaterThan(0);
        }

        const badges = page.getByTestId(TID.entityStatusBadge);
        const badgeCount = await badges.count();
        for (let i = 0; i < badgeCount; i += 1) {
          const badge = badges.nth(i);
          if (!(await badge.isVisible())) continue;
          await expect(badge).toHaveText(/\S+/);
        }
      }
    }
  }
});

test('[REQ-channel-034.S4] [UIC-B4] [UIC-B6] [UIC-B7] Attribute table stacks vertically below sm with top-right menu, 44px touch targets, and zero horizontal overflow', async ({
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
        .getByRole(UI.attributeRowMenu('Target audience').role, {
          name: UI.attributeRowMenu('Target audience').name,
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
        `Edit channel (${viewport.width}, ${colorScheme}): ☰ menu must sit right of Name at top of row`,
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
        .getByRole(UI.attributeRowMenu('Core thesis').role, {
          name: UI.attributeRowMenu('Core thesis').name,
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
