import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  card,
  channelCard,
  clearToasts,
  expandStep,
  findContext,
  openChannelDetail,
  openEditChannelModal,
  outputItem,
  planGuideDrawer,
  stepPauseToggle,
  stepRow,
  toastContaining,
  drawerEntered,
} from './support/app.js';

import {
  NAVBAR_EDGE_CONTEXTS,
  PAIRWISE_CONTEXTS,
  formatContext,
  openContextPage,
} from './support/contexts.js';
import {
  expectAlignment,
  expectAllStateOracles,
  expectAnchorsResolve,
  expectAttributeLabelsReadable,
  expectAxeClean,
  expectDocumentTitleAndNo404s,
  expectEntityProfileHeader,
  expectExplainTooltips,
  expectFocusNotObscured,
  expectHeaderAligned,
  expectLayersInViewport,
  expectMinFontSize,
  expectModalFooterVisible,
  expectNoClippedText,
  expectNoCounts,
  expectNoHoverOnlyLayers,
  expectHoverColourOnly,
  expectNoInnerScrollbars,
  expectPaintedEllipsis,
  expectRowCellsCentred,
  expectProfileIdentityFits,
  expectReflow,
  expectSentenceCase,
  expectToastsClearOfDialog,
  expectToastsTopLeft,
  readPageToastStack,
  expectTokenForms,
} from './support/oracles.js';
import {
  PRODUCING_ACTIVITY,
  STRESS_CHANNEL_NAME,
  STRESS_LONG_FIELD_LABEL,
  STRESS_LONG_UNBROKEN_FIELD_LABEL,
  STRESS_URL_DESCRIPTION,
  STRESS_URL_VALUE,
  WAITING_ACTIVITY,
  seedBoundaryProfile,
  seedNominalProfile,
  seedStressProfile,
  withActivityOverlay,
} from './support/profiles.js';
import { e2eSlot } from './support/stack.js';

function seriesEpisodeCard(page: Page): Locator {
  return card(page, UI.seriesEpisodeFieldsHeading.name);
}

/**
 * Verifies pointer feedback on one clickable control in `@media (hover: hover)`:
 * 1. `cursor: pointer`;
 * 2. visible theme-token hover change (background, border, or shadow);
 * 3. optional pressed `:active` state change (`transform` or surface shift while pointer is held
 *    down, cancelled off-target before releasing so navigation/clicks are not triggered).
 */
async function expectPointerFeedback(
  page: Page,
  locator: Locator,
  label: string,
  options: { checkPressedTransform?: boolean } = {},
): Promise<void> {
  const { checkPressedTransform = true } = options;

  await expect(locator, `${label}: control must be visible`).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);

  const rest = await readInteractionStyle(locator);
  expect(rest.cursor, `${label}: resting cursor must be pointer`).toBe('pointer');

  await locator.hover();
  let hovered = rest;
  await expect
    .poll(
      async () => {
        hovered = await readInteractionStyle(locator);
        return (
          hovered.cursor === 'pointer' &&
          (hovered.backgroundColor !== rest.backgroundColor ||
            hovered.borderColor !== rest.borderColor ||
            hovered.boxShadow !== rest.boxShadow)
        );
      },
      { message: `${label}: hovering did not change background, border, or shadow` },
    )
    .toBe(true);

  if (checkPressedTransform) {
    const box = await locator.boundingBox();
    expect(box, `${label}: control has no bounding box`).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    try {
      await expect
        .poll(
          async () => {
            const pressed = await readInteractionStyle(locator);
            return (
              pressed.transform !== hovered.transform ||
              pressed.backgroundColor !== hovered.backgroundColor ||
              pressed.boxShadow !== hovered.boxShadow
            );
          },
          { message: `${label}: holding mouse button (:active) produced no pressed state change` },
        )
        .toBe(true);
    } finally {
      // Move off the target before mouseup so the press cancels cleanly instead of firing click.
      await page.mouse.move(1, 1);
      await page.mouse.up();
    }
  }
}

async function readInteractionStyle(locator: Locator): Promise<InteractionStyleSnapshot> {
  return locator.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return {
      cursor: cs.cursor,
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderColor,
      boxShadow: cs.boxShadow,
      transform: cs.transform,
    };
  });
}

interface InteractionStyleSnapshot {
  cursor: string;
  backgroundColor: string;
  borderColor: string;
  boxShadow: string;
  transform: string;
}

async function expectStatusBadgeHasVisibleText(
  badge: Locator,
  expectedText: string,
  expectedStatus: string,
  label: string,
): Promise<void> {
  await expect(badge, `${label}: status badge must be visible`).toBeVisible();
  await expect(badge, `${label}: status badge data-status mismatch`).toHaveAttribute(
    'data-status',
    expectedStatus,
  );
  await expect(badge, `${label}: status badge text mismatch`).toHaveText(expectedText);

  const metrics = await badge.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      text: ((el as HTMLElement).innerText ?? el.textContent ?? '').trim(),
      visibility: cs.visibility,
      opacity: Number.parseFloat(cs.opacity),
      fontSize: Number.parseFloat(cs.fontSize),
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      ariaHidden: el.getAttribute('aria-hidden'),
      width: rect.width,
      height: rect.height,
    };
  });

  expect(metrics.text, `${label}: rendered badge text must not be empty`).toBe(expectedText);
  expect(metrics.visibility, `${label}: badge text must be visible`).toBe('visible');
  expect(metrics.opacity, `${label}: badge must be opaque`).toBeGreaterThan(0.5);
  expect(metrics.fontSize, `${label}: badge text must have readable font size`).toBeGreaterThan(9);
  expect(metrics.color, `${label}: text colour must differ from badge background`).not.toBe(
    metrics.backgroundColor,
  );
  expect(metrics.ariaHidden, `${label}: badge text must not be aria-hidden`).not.toBe('true');
  expect(metrics.width, `${label}: badge box must contain text width`).toBeGreaterThan(24);
  expect(metrics.height, `${label}: badge box must contain text height`).toBeGreaterThan(14);
}

/** Reads the currently painted colour scheme, body background, `--mantine-color-body`, and storage. */
async function readPaintedScheme(page: Page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const probe = document.createElement('div');
    probe.style.backgroundColor = 'var(--mantine-color-body)';
    document.body.append(probe);
    const expectedBody = getComputedStyle(probe).backgroundColor;
    probe.remove();

    return {
      scheme: document.documentElement.getAttribute('data-mantine-color-scheme'),
      body: body.backgroundColor,
      expectedBody,
      stored: window.localStorage.getItem('mantine-color-scheme-value'),
    };
  });
}

/** Relative luminance of an `rgb()`/`rgba()` CSS colour, 0 (black) to 1 (white). */
function luminance(color: string): number {
  const parts = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [r = 0, g = 0, b = 0] = parts;
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Installs an early init script that observes every `data-mantine-color-scheme` value set on
 * `<html>` from before first paint through React hydration so any wrong-scheme flash is captured.
 */
async function trackSchemeTransitions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const history: string[] = [];
    const record = () => {
      const value = document.documentElement?.getAttribute('data-mantine-color-scheme');
      if (value && history[history.length - 1] !== value) {
        history.push(value);
      }
    };
    (window as unknown as { __schemeHistory: string[] }).__schemeHistory = history;
    const observer = new MutationObserver(() => {
      record();
    });
    const attach = () => {
      if (document.documentElement) {
        record();
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-mantine-color-scheme'],
        });
      }
    };
    attach();
    document.addEventListener('readystatechange', attach);
    document.addEventListener('DOMContentLoaded', record);
  });
}

async function readSchemeHistory(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as { __schemeHistory?: string[] }).__schemeHistory ?? [],
  );
}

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

/**
 * Control scope for REQ-channel-026.S4:
 * Every visible interactive control with ARIA role `button`, `link`, `combobox`, or `textbox`
 * rendered on `/channels` and `/channels/:id` at `375×667` (covering `UI.navToggleBurger`,
 * `UI.navBrandLink`, `UI.newChannelButton`, `UI.channelCardSelectButton`, `UI.editChannelButton`,
 * `UI.deleteEntityButton('channel')`, `UI.addOutputButton`, `UI.editSeriesEpisodeFieldsButton`,
 * `UI.dragOutputHandle`, `UI.editOutputBriefButton`, `UI.removeOutputButton`, `TID.actorChip`, and
 * `UI.saveChannelChangesButton`).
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

test('[UIC-A6] [UIC-B3] [UIC-B4] [UIC-B7] [UIC-F4] [REQ-channel-026.S1] /channels and /channels/$id pass layout, text, touch, and card-height oracles across all 12 pairwise contexts', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(120_000);

  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  for (const ctx of PAIRWISE_CONTEXTS) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;

    try {
      await session.page.goto('/channels');
      await expect(
        session.page.getByRole(UI.channelsPageHeading.role, {
          level: 1,
          name: UI.channelsPageHeading.name,
        }),
      ).toBeVisible();
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectAllStateOracles(session.page, ctx, '/channels at rest');

      await openChannelDetail(session.page, target.id, target.name);
      await expectAllStateOracles(session.page, ctx, '/channels/$id at rest');

      expect(session.errors, `${formatContext(ctx)}: unexpected console/page errors`).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-B2] [UIC-B3] [UIC-B4] [UIC-E6] [REQ-channel-027.S2] channel descriptions expand deliberately without a hover layer', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);
  for (const ctx of [findContext('CTX-01'), findContext('CTX-02'), findContext('CTX-10')]) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    const snippet =
      ctx.profile === 'stress' ? STRESS_URL_DESCRIPTION.slice(0, 40) : 'long-horizon equity cycles';
    try {
      await session.page.goto('/channels');
      const card = channelCard(session.page, target.name);
      const trigger = card.getByTestId(TID.channelCardDescription);
      await expect(trigger).toBeVisible();
      if (ctx.input === 'mouse') {
        await trigger.hover();
        await session.page.waitForTimeout(400);
        await expect(session.page.getByRole(UI.tooltipPopup.role)).toHaveCount(0);
      }
      const expand = UI.fadeClampExpand('Description');
      const button = card.getByRole(expand.role, { name: expand.name });
      await expect(button).toBeVisible();
      if (ctx.input === 'keyboard') {
        await button.focus();
        await session.page.keyboard.press('Enter');
      } else await button.click();
      await expect(trigger).toContainText(snippet);
      await expectNoClippedText(session.page, `${formatContext(ctx)} :: expanded description`);
      const collapse = UI.fadeClampCollapse('Description');
      await expect(card.getByRole(collapse.role, { name: collapse.name })).toBeVisible();
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-E6] [UIC-G1] [UIC-B7] [REQ-channel-028.S2] Setup refusal opens only through its info trigger', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);
  for (const ctx of [
    findContext('CTX-01'),
    findContext('CTX-02'),
    findContext('CTX-03'),
    findContext('CTX-06'),
    findContext('CTX-10'),
  ]) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.setupChannel : nominal.setupChannel;
    try {
      await session.page.goto('/channels');
      const card = channelCard(session.page, target.name);
      const badge = card.getByTestId(TID.entityStatusBadge);
      const info = card.getByRole(UI.statusRefusalInfoButton.role, {
        name: UI.statusRefusalInfoButton.name,
      });
      const popover = session.page.getByTestId(TID.statusRefusalPopover);
      await expect(badge).toHaveText('Setup');
      if (ctx.input === 'mouse') {
        await badge.hover();
        await session.page.waitForTimeout(400);
        await expect(popover).toHaveCount(0);
      }
      await expect(info).toBeVisible();
      if (ctx.input === 'touch') await info.tap();
      else if (ctx.input === 'keyboard') {
        await info.focus();
        await session.page.keyboard.press('Enter');
      } else await info.click();
      await expect(popover).toContainText('No outputs');
      await session.page.keyboard.press('Escape');
      await expect(popover).toBeHidden();

      await openChannelDetail(session.page, target.id, target.name);
      const detailInfo = session.page.getByRole(UI.statusRefusalInfoButton.role, {
        name: UI.statusRefusalInfoButton.name,
      });
      await detailInfo.click();
      await expect(popover).toContainText('No outputs');
      await expectAllStateOracles(session.page, ctx, 'status refusal open');
      await session.page.keyboard.press('Escape');
      await expect(popover).toBeHidden();
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-A6] [UIC-B4] [UIC-B7] [UIC-E3] [UIC-G5] [REQ-channel-032.S2] EditChannelModal passes size, touch-target, reflow, and confirm-discard oracles across mobile and desktop', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-03'), // 320 dark touch stress
    findContext('CTX-05'), // 375 light keyboard stress
    findContext('CTX-10'), // 1440 light mouse stress
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      const modal = await openEditChannelModal(session.page);

      // Verify >= 44x44px touch targets on every modal control (incl. close icon) and unique footer Cancel.
      await expectAllStateOracles(session.page, ctx, 'EditChannelModal open-clean', {
        checkCards: false,
      });
      await expect(
        modal.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
      ).toHaveCount(1);

      const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
      });
      await descInput.fill(`Updated lean description in ${ctx.id}.`);
      await expectAllStateOracles(session.page, ctx, 'EditChannelModal open-dirty', {
        checkCards: false,
      });

      await session.page.keyboard.press('Escape');
      const discardBtn = modal.getByRole(UI.discardChangesButton.role, {
        name: UI.discardChangesButton.name,
      });
      const keepBtn = modal.getByRole(UI.keepEditingButton.role, {
        name: UI.keepEditingButton.name,
      });
      await expect(discardBtn).toBeVisible();
      await expect(keepBtn).toBeVisible();
      await expectAllStateOracles(session.page, ctx, 'EditChannelModal confirm-discard', {
        checkCards: false,
      });

      await keepBtn.click();
      await expect(descInput).toHaveValue(`Updated lean description in ${ctx.id}.`);

      await session.page.keyboard.press('Escape');
      await discardBtn.click();
      await expect(modal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] [UIC-A6] [REQ-channel-032.S3] Saving EditChannelModal keeps toasts clear of modal footer controls', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);
  const footerControls = [UI.cancelModalButton.name, UI.saveChannelChangesButton.name];

  for (const ctx of [findContext('CTX-10'), findContext('CTX-05')]) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      const modal = await openEditChannelModal(session.page);

      const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
      });
      await descInput.fill(`Saved lean description in ${ctx.id}.`);
      const saveBtn = modal.getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      });
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await expect(toastContaining(session.page, 'Channel saved')).toBeVisible();

      const saveLabel = `${formatContext(ctx)} :: EditChannelModal open-saved footer clearance`;
      await expectToastsClearOfDialog(session.page, saveLabel, {
        onlyControlNames: footerControls,
      });
      if (ctx.id === 'CTX-10') {
        await expectToastsClearOfDialog(session.page, `${saveLabel} (all controls)`);
      }
      await expectLayersInViewport(session.page, saveLabel);
      await expectReflow(session.page, saveLabel);

      await clearToasts(session.page);
      await modal.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }).click();
      await expect(modal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] [UIC-A6] Toasts stay clear of drawer controls on mobile Edit channel and desktop fields', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);

  // 1. Mobile 320x640 Edit channel: pending toast must not cover Close edit channel.
  const mobileCtx = findContext('CTX-03');
  const mobile = await openContextPage(browser, mobileCtx);
  try {
    await openChannelDetail(mobile.page, stress.channel.id, STRESS_CHANNEL_NAME);
    const modal = await openEditChannelModal(mobile.page);
    await modal
      .getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
      })
      .fill('Mobile save description.');
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await mobile.page.route(`**/channels/${stress.channel.id}`, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      await held;
      return route.continue();
    });
    try {
      await modal
        .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
        .click();
      await expect(toastContaining(mobile.page, 'Saving…')).toBeVisible();
      await expectToastsClearOfDialog(
        mobile.page,
        `${formatContext(mobileCtx)} :: Edit channel pending toast`,
      );
    } finally {
      release();
    }
    await expect(toastContaining(mobile.page, 'Channel saved')).toBeVisible();
    await expect(modal).toBeHidden();
  } finally {
    await mobile.close();
  }

  // 2. Desktop 1440x900 tall Series and episode fields Modal: toast must not overlap dialog controls.
  const desktopCtx = findContext('CTX-10');
  const desktop = await openContextPage(browser, desktopCtx);
  try {
    await openChannelDetail(desktop.page, stress.channel.id, STRESS_CHANNEL_NAME);
    await desktop.page
      .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      })
      .click();
    const fieldsModal = desktop.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    await drawerEntered(fieldsModal);
    const coreThesisChip = UI.presetSuggestionChip('Core Thesis');
    await fieldsModal
      .getByRole(coreThesisChip.role, { name: new RegExp(`^${coreThesisChip.name}$`, 'i') })
      .click();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await desktop.page.route(`**/channels/${stress.channel.id}/fields/*`, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      await held;
      return route.continue();
    });
    try {
      await fieldsModal
        .getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name })
        .click();
      await expect(toastContaining(desktop.page, 'Saving fields…')).toBeVisible();
      await expectToastsClearOfDialog(
        desktop.page,
        `${formatContext(desktopCtx)} :: Edit fields pending toast`,
      );
    } finally {
      release();
    }
    await expect(toastContaining(desktop.page, 'Fields saved')).toBeVisible();
    await expect(fieldsModal).toBeHidden();
  } finally {
    await desktop.close();
  }
});

test('[UIC-A6] [UIC-A7] [UIC-B2] [UIC-B3] [UIC-B4] [UIC-B7] [UIC-G4] [REQ-channel-027.S5] [REQ-channel-031.S3] AddOutputModal, CustomFieldsModal, and DescriptionCard Collapse boundaries pass oracles in every state', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(90_000);

  await channelsApi.removeAll();
  const boundary = await seedBoundaryProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const desktopCtx = findContext('CTX-10');
  const boundarySession = await openContextPage(browser, desktopCtx);
  try {
    // Channel-level fields render directly in profile header at both 3 and 4 (never collapsed).
    await openChannelDetail(
      boundarySession.page,
      boundary.exactThreeFields.id,
      boundary.exactThreeFields.name,
    );
    await expect(boundarySession.page.getByTestId(TID.profileFieldItem)).toHaveCount(3);
    await expectAllStateOracles(boundarySession.page, desktopCtx, 'boundary 3 fields at rest');

    await openChannelDetail(boundarySession.page, boundary.fourFields.id, boundary.fourFields.name);
    await expect(boundarySession.page.getByTestId(TID.profileFieldItem)).toHaveCount(4);
    await expectAllStateOracles(boundarySession.page, desktopCtx, 'boundary 4 fields at rest');

    expect(boundarySession.errors).toEqual([]);
  } finally {
    await boundarySession.close();
  }

  const modalContexts = [findContext('CTX-01'), findContext('CTX-08'), findContext('CTX-10')];

  for (const ctx of modalContexts) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);

      // Profile header renders all 5 channel fields including the long unbroken URL value.
      await expect(session.page.getByTestId(TID.profileFieldItem)).toHaveCount(5);
      await expect(
        session.page
          .getByTestId(TID.profileFieldItem)
          .filter({ hasText: STRESS_URL_VALUE })
          .first(),
      ).toBeVisible();

      // Series & episode card collapses > 3 active rows behind Show N more / Show less.
      const seCard = seriesEpisodeCard(session.page);
      const showMore = seCard.getByRole(UI.showMoreButton.role, {
        name: UI.showMoreButton.name,
        exact: true,
      });
      await expect(showMore).toBeVisible();
      await showMore.click();
      const showLess = seCard.getByRole(UI.showLessFieldsButton.role, {
        name: UI.showLessFieldsButton.name,
      });
      await expect(showLess).toBeVisible();
      await expectAllStateOracles(session.page, ctx, 'SeriesEpisodeFieldsCard expanded stress');
      await showLess.click();

      await session.page
        .getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name })
        .click();
      const addModal = session.page.getByRole(UI.addOutputModal.role, {
        name: UI.addOutputModal.name,
      });
      await expect(addModal).toBeVisible();
      await drawerEntered(addModal);
      await expect(session.page.getByRole(UI.tooltipPopup.role)).toHaveCount(0);
      await expectAllStateOracles(session.page, ctx, 'AddOutputModal open-empty', {
        checkCards: false,
      });

      const kindSelect = addModal.getByRole(UI.outputKindSelect.role, {
        name: UI.outputKindSelect.name,
      });
      const stepSelect = addModal.getByRole(UI.outputStepSelect.role, {
        name: UI.outputStepSelect.name,
      });
      await kindSelect.selectOption('script');
      await expect(stepSelect).toBeDisabled();
      await kindSelect.selectOption('document');
      await expect(stepSelect).toBeEnabled();

      await addModal
        .getByRole(UI.addOutputCloseButton.role, { name: UI.addOutputCloseButton.name })
        .click();
      await expect(addModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await drawerEntered(fieldsModal);
      await expectAllStateOracles(session.page, ctx, 'EditFieldsModal open', {
        checkCards: false,
      });

      if (ctx.id === 'CTX-10') {
        const coreThesisChip = UI.presetSuggestionChip('Core Thesis');
        const chip = fieldsModal.getByRole(coreThesisChip.role, {
          name: new RegExp(`^${coreThesisChip.name}$`, 'i'),
        });
        await expect(chip).toBeVisible();
        await chip.click();
        await expect(chip).toHaveCount(0);
        await fieldsModal
          .getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name })
          .click();
        await expect(toastContaining(session.page, 'Fields saved')).toBeVisible();
        await clearToasts(session.page);
      }

      await session.page.keyboard.press('Escape');
      await expect(fieldsModal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-B4] [UIC-B7] [UIC-G2] [REQ-channel-029.S1] [REQ-channel-029.S2] ActivityZone is absent when idle and resolves #outputs-review-map anchor below sticky header when waiting or producing', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  const contexts = [findContext('CTX-03'), findContext('CTX-10')];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expect(session.page.getByTestId(TID.activityZone)).toHaveCount(0);

      const removeWaiting = await withActivityOverlay(
        session.page,
        nominal.channel.id,
        WAITING_ACTIVITY,
      );
      try {
        await session.page.reload();
        const zone = session.page.getByTestId(TID.activityZone);
        await expect(zone).toBeVisible();
        await expect(session.page.getByTestId(TID.entityStatusBadge)).toHaveText('Needs you');
        await expectAllStateOracles(session.page, ctx, 'ActivityZone waiting');
        await expectAnchorsResolve(session.page, `${formatContext(ctx)} :: ActivityZone`);

        const reviewLink = zone.getByRole('link').first();
        await expect(reviewLink).toBeVisible();
        await expect(reviewLink).toHaveAttribute('href', '#production-plan');
        await reviewLink.click();

        const targetTopCheck = await session.page.evaluate(() => {
          const hash = window.location.hash.slice(1);
          const target = hash ? document.getElementById(hash) : null;
          if (!target) return { found: false, top: -999, headerBottom: 0 };
          const banner = document.querySelector('[role="banner"]');
          const headerBottom = banner ? banner.getBoundingClientRect().bottom : 56;
          return {
            found: true,
            top: target.getBoundingClientRect().top,
            headerBottom,
          };
        });
        expect(targetTopCheck.found).toBe(true);
        expect(
          targetTopCheck.top,
          `${formatContext(ctx)}: anchor target top (${targetTopCheck.top}px) must not be hidden under sticky header (${targetTopCheck.headerBottom}px)`,
        ).toBeGreaterThanOrEqual(targetTopCheck.headerBottom - 4);
      } finally {
        await removeWaiting();
      }

      const removeProducing = await withActivityOverlay(
        session.page,
        nominal.channel.id,
        PRODUCING_ACTIVITY,
      );
      try {
        await session.page.reload();
        await expect(session.page.getByTestId(TID.activityZone)).toBeVisible();
        await expect(session.page.getByTestId(TID.entityStatusBadge)).toHaveText('Producing');
        await expectAllStateOracles(session.page, ctx, 'ActivityZone producing');
      } finally {
        await removeProducing();
      }

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-A7] [UIC-B4] [UIC-B5] [UIC-B7] [UIC-C3] [UIC-E1] [REQ-channel-026.S2] [REQ-channel-027.S3] [REQ-channel-027.S4] Mobile nav, delete in-place confirm, Popovers, and IconAction Tooltips pass oracles in open states', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  const mobileCtx = findContext('CTX-06');
  const mobile = await openContextPage(browser, mobileCtx);
  try {
    await mobile.page.goto('/channels');
    const burger = mobile.page.getByRole(UI.navToggleBurger.role, {
      name: UI.navToggleBurger.name,
    });
    const navbar = mobile.page.getByTestId(TID.appNavbar);
    await expect(burger).toBeVisible();
    await expect(navbar).toBeHidden();

    await burger.tap();
    await expect(navbar).toBeVisible();
    // Mantine slides the navbar in from the left: wait for the motion to finish so the reflow oracle
    // measures the open position, not a mid-transition frame off the viewport.
    await expect
      .poll(async () => (await navbar.boundingBox())?.x ?? -1, {
        message: 'mobile navbar slides fully into view',
      })
      .toBeGreaterThanOrEqual(0);
    await expectAllStateOracles(mobile.page, mobileCtx, 'mobile navbar expanded');
    await mobile.page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).tap();
    await expect(navbar).toBeHidden();

    await openChannelDetail(mobile.page, nominal.channel.id, nominal.channel.name);

    const deleteId = UI.deleteEntityButton('channel');
    const deleteBtn = mobile.page.getByRole(deleteId.role, { name: deleteId.name });
    await deleteBtn.tap();
    await expect(mobile.page.getByRole('dialog')).toHaveCount(0);
    await expect(
      mobile.page.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'EntityHeader delete confirming');
    await mobile.page
      .getByRole(UI.cancelDeleteButton.role, { name: UI.cancelDeleteButton.name })
      .tap();
    await expect(deleteBtn).toBeVisible();

    const planInfoBtn = mobile.page.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await planInfoBtn.tap();
    const planDrawer = mobile.page.getByRole(planGuideDrawer.role, {
      name: planGuideDrawer.name,
    });
    await expect(planDrawer).toBeVisible();
    await drawerEntered(planDrawer);
    await expect
      .poll(async () => (await planDrawer.boundingBox())?.x ?? 9999, {
        message: 'plan guide drawer slides fully into view',
      })
      .toBeLessThanOrEqual(1);
    const closeExplanation = planDrawer.getByRole(UI.closeExplanationButton.role, {
      name: UI.closeExplanationButton.name,
    });
    await expect(closeExplanation).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'Production plan InfoTip open');
    await mobile.page.keyboard.press('Escape');
    await expect(planDrawer).toBeHidden();

    const seInfoBtn = mobile.page.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    });
    await seInfoBtn.tap();
    const fieldsDrawer = mobile.page.getByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
      name: UI.seriesEpisodeFieldsExplanationDrawer.name,
    });
    await expect(fieldsDrawer).toBeVisible();
    await drawerEntered(fieldsDrawer);
    await expect
      .poll(async () => (await fieldsDrawer.boundingBox())?.x ?? 9999, {
        message: 'fields drawer slides fully into view',
      })
      .toBeLessThanOrEqual(1);
    await expectAllStateOracles(mobile.page, mobileCtx, 'Series/episode fields InfoTip open');
    await mobile.page.keyboard.press('Escape');
    await expect(fieldsDrawer).toBeHidden();

    expect(mobile.errors).toEqual([]);
  } finally {
    await mobile.close();
  }

  const desktopCtx = findContext('CTX-11');
  const desktop = await openContextPage(browser, desktopCtx);
  try {
    await openChannelDetail(desktop.page, nominal.channel.id, nominal.channel.name);

    const schemeToggle = desktop.page.getByRole(UI.colorSchemeToggle.role, {
      name: UI.colorSchemeToggle.name,
    });
    await schemeToggle.focus();
    const tooltip = desktop.page.getByRole(UI.tooltipPopup.role);
    await desktop.page.waitForTimeout(400);
    await expect(tooltip).toHaveCount(0);

    const planInfoBtn = desktop.page.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await planInfoBtn.click();
    const planDrawer = desktop.page.getByRole(planGuideDrawer.role, {
      name: planGuideDrawer.name,
    });
    await expect(planDrawer).toBeVisible();
    await drawerEntered(planDrawer);
    // The drawer slides in from the right: measure once it has fully settled inside the viewport.
    await expect
      .poll(
        async () => {
          const box = await planDrawer.boundingBox();
          const viewport = desktop.page.viewportSize();
          if (!box || !viewport) return 9999;
          return Math.max(0, box.x + box.width - viewport.width);
        },
        { message: 'desktop plan guide drawer slides fully into view' },
      )
      .toBeLessThanOrEqual(1);
    await expectAllStateOracles(desktop.page, desktopCtx, 'desktop dark Production plan InfoTip');
    await desktop.page.keyboard.press('Escape');
    await expect(planDrawer).toBeHidden();
    await expect(planInfoBtn).toBeFocused();

    // Thumbnail B is the 4th Assembly row, hidden until the step expands (REQ-channel-030 M7).
    // D12: the row's two actions are inline icons, so every state oracle runs over them; there is
    // no menu to open and no Move up / Move down item (D11).
    await expandStep(desktop.page, 'Assembly', 2);
    const thumbB = outputItem(desktop.page, 'Thumbnail B');
    const pencil = UI.editOutputBriefButton('Thumbnail B');
    const trash = UI.removeOutputButton('Thumbnail B');
    await expect(thumbB.getByRole(pencil.role, { name: pencil.name })).toBeVisible();
    await expect(thumbB.getByRole(trash.role, { name: trash.name })).toBeVisible();
    await expect(thumbB.getByRole('button', { name: /^Actions for / })).toHaveCount(0);
    await expectAllStateOracles(desktop.page, desktopCtx, 'desktop dark OutputRow inline actions');
    await expect(desktop.page.getByRole('menuitem', { name: /^Move (up|down)$/ })).toHaveCount(0);

    expect(desktop.errors).toEqual([]);
  } finally {
    await desktop.close();
  }
});

test('[UIC-G3] [UIC-C4] [REQ-channel-030.S2] [REQ-channel-030.S4] OutputPlanCard fast single-frame pointer drag persists new order and CONFLICT rolls back cleanly', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const desktopCtx = findContext('CTX-10');
  const session = await openContextPage(browser, desktopCtx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await expandStep(session.page, 'Assembly', 2);

    const assembly = session.page.getByTestId(TID.stepTimelineItem('assembly'));
    const assemblyNames = async () => assembly.getByTestId(TID.outputItemName).allTextContents();

    expect(await assemblyNames()).toEqual([
      'Video',
      'Package',
      'Thumbnail A',
      'Thumbnail B',
      'Shorts',
    ]);

    const handleBId = UI.dragOutputHandle('Thumbnail B');
    const handleAId = UI.dragOutputHandle('Thumbnail A');
    const handleB = assembly.getByRole(handleBId.role, { name: handleBId.name });
    const handleA = assembly.getByRole(handleAId.role, { name: handleAId.name });

    await handleB.scrollIntoViewIfNeeded();
    const boxB = await handleB.boundingBox();
    const boxA = await handleA.boundingBox();
    expect(boxB).not.toBeNull();
    expect(boxA).not.toBeNull();

    // Fast single-frame pointer drag (`steps: 1` + immediate `mouseup`): proves the mouse sensor
    // flushes queued animation-frame moves before dropping instead of cancelling the reorder.
    await session.page.mouse.move(boxB!.x + boxB!.width / 2, boxB!.y + boxB!.height / 2);
    await session.page.mouse.down();
    await session.page.mouse.move(boxA!.x + boxA!.width / 2, boxA!.y + boxA!.height / 2, {
      steps: 1,
    });
    await session.page.mouse.up();

    // The reorder outcome is the row order the owner sees and the plan the server stores: a
    // passive reorder saves quietly, so the server is the proof (`D18`).
    await expect
      .poll(async () => assemblyNames(), { message: 'single-frame drag reorder in Assembly' })
      .toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);
    await expect
      .poll(
        async () =>
          (await channelsApi.get(nominal.channel.id)).outputPlan.types
            .filter((type) => type.step === 'assembly')
            .map((type) => type.name),
        { message: 'the passive reorder reaches the server' },
      )
      .toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);
    await expect(session.page.getByTestId(TID.toastItem)).toHaveCount(0);

    const stored = await channelsApi.get(nominal.channel.id);
    const storedAssembly = stored.outputPlan.types
      .filter((t) => t.step === 'assembly')
      .map((t) => t.name);
    expect(storedAssembly).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

    await handleA.focus();
    await session.page.keyboard.press('Space');
    await session.page.keyboard.press('ArrowUp');
    await expect(outputItem(session.page, 'Thumbnail A')).toHaveAttribute('data-dragging', 'true');
    await session.page.keyboard.press('Escape');
    expect(await assemblyNames()).toEqual([
      'Video',
      'Package',
      'Thumbnail B',
      'Thumbnail A',
      'Shorts',
    ]);

    // Real server CAS conflict: mutate output plan from API while browser still holds older basePlan.
    await clearToasts(session.page);
    const reorderedFromOtherTab = [...stored.outputPlan.types];
    const thumbAIdx = reorderedFromOtherTab.findIndex((t) => t.name === 'Thumbnail A');
    const shortsIdx = reorderedFromOtherTab.findIndex((t) => t.name === 'Shorts');
    const tmp = reorderedFromOtherTab[thumbAIdx]!;
    reorderedFromOtherTab[thumbAIdx] = reorderedFromOtherTab[shortsIdx]!;
    reorderedFromOtherTab[shortsIdx] = tmp;
    await channelsApi.updateOutputPlan(nominal.channel.id, reorderedFromOtherTab);

    // Keyboard reorder on the grip while the server holds a newer plan: the CAS save is refused
    // (D11: no Move up menu item to click).
    await handleA.focus();
    await session.page.keyboard.press('Space');
    await session.page.keyboard.press('ArrowUp');
    await session.page.keyboard.press('Space');

    const errorToast = session.page
      .getByRole(UI.toastRegion.role)
      .getByTestId(TID.toastItem)
      .last();
    await expect(errorToast).toBeVisible();
    await expect(errorToast).toHaveAttribute('data-status', 'error');

    // After CONFLICT rollback + query invalidation, DOM matches server-confirmed order.
    await expect
      .poll(async () => assemblyNames())
      .toEqual(['Video', 'Package', 'Thumbnail B', 'Shorts', 'Thumbnail A']);
  } finally {
    await session.close();
  }
});

test('[UIC-E1] [UIC-E3] [UIC-F3] /channels passes axe-core WCAG 2.2 AA audit in light and dark schemes', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await seedNominalProfile(channelsApi);
  await seedStressProfile(channelsApi);

  for (const ctx of [findContext('CTX-01'), findContext('CTX-02'), findContext('CTX-10')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await session.page.goto('/channels');
      await expect(
        session.page.getByRole(UI.channelsPageHeading.role, {
          level: 1,
          name: UI.channelsPageHeading.name,
        }),
      ).toBeVisible();
      await expectAxeClean(session.page, `${formatContext(ctx)} :: /channels`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-E1] [UIC-E3] [UIC-F3] /channels/$id (populated and Setup empty plan) passes axe-core WCAG 2.2 AA audit', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);

  for (const ctx of [findContext('CTX-03'), findContext('CTX-10')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      await expectAxeClean(session.page, `${formatContext(ctx)} :: /channels/$id populated`);

      await openChannelDetail(session.page, stress.setupChannel.id, stress.setupChannel.name);
      await expectAxeClean(session.page, `${formatContext(ctx)} :: /channels/$id empty Setup`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-E2] Tab and Shift+Tab focus walks stay below the sticky header and inside the viewport on /channels, /channels/$id stress, and open modals', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(120_000);

  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  // Pairwise contexts spanning 1440 and 320, light and dark, stress and nominal.
  const contexts = [
    findContext('CTX-01'), // 320 light stress
    findContext('CTX-02'), // 320 dark nominal
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-12'), // 1440 dark stress
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;

    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: /channels/$id`);

      // Also verify focus clearance inside open editor modals (Edit channel and Edit fields).
      const editModal = await openEditChannelModal(session.page);
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: EditChannelModal`);
      await session.page.keyboard.press('Escape');
      await expect(editModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await drawerEntered(fieldsModal);
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: EditFieldsModal`);
      await session.page.keyboard.press('Escape');
      await expect(fieldsModal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] page toasts dock top-left on desktop, under the header on a phone, and never cover the AppShell header', async ({
  browser,
  channelsApi,
}) => {
  // RULE-toast-place (owner 2026-12-22): from `sm` up the region takes the viewport's top-left corner
  // under the header; below `sm` it is a band under the header.
  for (const ctx of [
    findContext('CTX-07'),
    findContext('CTX-10'),
    findContext('CTX-05'),
    findContext('CTX-01'),
  ]) {
    await channelsApi.removeAll();
    const nominal = await seedNominalProfile(channelsApi);
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

      // An explicit write (removing an output) raises the success toast; a gate or salvage change is
      // a passive submit now and raises none (`D18`, `RULE-passive-submit`).
      const removeSeriesPlan = UI.removeOutputButton('Series plan');
      await session.page.getByRole(removeSeriesPlan.role, { name: removeSeriesPlan.name }).click();
      await expect(session.page.getByTestId(TID.toastItem).last()).toBeVisible();

      await expectToastsTopLeft(session.page, formatContext(ctx));
      // The invariants that stay true at every width: a toast never sits in the header and never
      // overlaps a header control.
      await expectToastsClearOfDialog(
        session.page,
        `${formatContext(ctx)} :: page toast vs AppShell header`,
      );

      await clearToasts(session.page);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] two stacked page toasts put the newest nearest the top-left corner', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  // Two toasts that both stay on screen: a success toast replaces an older actionless success one,
  // so the pair is two failed explicit writes — each error waits for its own dismissal. Step gates
  // and salvage are passive submits (`D18`) and would batch into one, so the removals are used.
  const failWrite = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        defined: false,
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
        message: 'Plan store refused the write',
      }),
    });
  };

  const removeOutput = async (name: string) => {
    const id = UI.removeOutputButton(name);
    await session.page.getByRole(id.role, { name: id.name }).click();
  };

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await session.page.route(`**/channels/${nominal.channel.id}/output-plan`, failWrite);

    await removeOutput('Series plan');
    await expect(session.page.getByTestId(TID.toastItem)).toHaveCount(1);
    await removeOutput('Research');
    await expect(session.page.getByTestId(TID.toastItem)).toHaveCount(2);

    const newest = session.page.getByTestId(TID.toastItem).last();
    const older = session.page.getByTestId(TID.toastItem).first();
    const newestBox = await newest.boundingBox();
    const olderBox = await older.boundingBox();
    expect(newestBox).not.toBeNull();
    expect(olderBox).not.toBeNull();
    // The newest is the upper one, nearest the top-left corner.
    expect(newestBox!.y).toBeLessThan(olderBox!.y);

    await expectToastsTopLeft(session.page, `${formatContext(ctx)} :: two stacked`);
    // This test provokes two deliberate 500s; their console lines are the only errors allowed.
    const unexpectedErrors = session.errors.filter(
      (error) =>
        !error.startsWith(
          'console.error: Failed to load resource: the server responded with a status of 500',
        ),
    );
    expect(unexpectedErrors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-C4] a tall page-toast stack stays below the AppShell header and inside the viewport, and keeps its newest toast on screen', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  // CTX-07 is the 768x1024 tablet: the narrowest desktop width, where the stack has the least room
  // under the AppShell header.
  const ctx = findContext('CTX-07');
  const session = await openContextPage(browser, ctx);

  const failWrite = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        defined: false,
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
        message: 'Plan store refused the write',
      }),
    });
  };

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await session.page.route(`**/channels/${nominal.channel.id}/output-plan`, failWrite);

    // Fifteen persistent error toasts is the region's `limit`: the tallest stack a page can hold.
    // Each failed explicit write (removing an output) waits for its own dismissal, so all stay up.
    // A step gate or salvage change would not: passive submits batch into one toast (`D18`).
    const removeOutput = UI.removeOutputButton('Series plan');
    for (let i = 0; i < 15; i += 1) {
      const control = session.page.getByRole(removeOutput.role, { name: removeOutput.name });
      // The page sends one write at a time and disables the control while it is in flight
      // (REQ-channel-018), so a press waits for the previous removal to settle: a press made
      // mid-request sends nothing and would leave the stack short of its fifteen toasts.
      await expect(control).toBeEnabled();
      await control.focus();
      // Keyboard activation: by the ninth toast the stack itself covers the plan, so a pointer
      // click would be intercepted by the very region whose geometry this test measures.
      await session.page.keyboard.press('Enter');
      await expect(session.page.getByTestId(TID.toastItem)).toHaveCount(i + 1);
      // The new toast starts pending and settles to its persistent error once the 500 lands; the
      // control re-enables with it, which is the signal the next press may go ahead.
      await expect(session.page.getByTestId(TID.toastItem).last()).toHaveAttribute(
        'data-status',
        'error',
      );
      await expect(control).toBeEnabled();
    }
    await session.page.waitForTimeout(400);

    const stack = await readPageToastStack(session.page);

    expect(stack.region).not.toBeNull();
    const region = stack.region!;

    // The clamp: the region starts under the header and a stack taller than the space below it is
    // cut at the bottom, where the oldest toasts are.
    expect(stack.appHeaderBottom).not.toBeNull();
    expect(
      region.top,
      `the page-toast region's top (${Math.round(region.top)}px) must stay below the AppShell header's bottom (${Math.round(stack.appHeaderBottom!)}px)`,
    ).toBeGreaterThanOrEqual(stack.appHeaderBottom! - 1);

    expect(region.bottom).toBeLessThanOrEqual(stack.viewportHeight + 1);

    // Clamped by `overflow: clip`, so it can never become an inner scroller (RULE-fade-clamp), not
    // even when keyboard focus reaches a cut toast.
    expect(stack.regionOverflowY).toBe('clip');

    // The newest toast — the one nearest the top-left corner — stays fully on screen and is the
    // highest of the stack. The overflow that is cut is the oldest end, not the newest.
    expect(stack.newest).not.toBeNull();
    expect(stack.newest!.bottom).toBeLessThanOrEqual(stack.viewportHeight + 1);
    expect(stack.newest!.top).toBeGreaterThanOrEqual(-1);
    expect(stack.oldest).not.toBeNull();
    expect(stack.newest!.top).toBeLessThan(stack.oldest!.top);

    expect(session.errors.filter((error) => !error.includes('status of 500'))).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-C4] a toast raised inside an editor modal shows in the same top-left corner and the dialog stays clear of it', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);
  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    const modal = await openEditChannelModal(session.page);

    await modal
      .getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
      })
      .fill('Band placement check.');
    await modal
      .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
      .click();
    const toast = session.page.getByTestId(TID.toastItem).last();
    await expect(toast).toBeVisible();

    // Same corner as a page toast, while the live region stays inside the dialog for assistive tech.
    await expect(modal.getByTestId(TID.toastItem)).toHaveCount(1);
    await expectToastsTopLeft(session.page, `${formatContext(ctx)} :: dialog toast`);
    await expectToastsClearOfDialog(session.page, `${formatContext(ctx)} :: dialog toast`);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-C4] a persistent page toast leaves the page last control focused and visible, not covered', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  // CTX-10: 1440 light mouse, the desktop case.
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  // A failed write settles to a persistent error toast, so the page's controls are enabled again
  // and the toast stays up while focus is checked (a success toast would auto-close in 5s).
  const failWrite = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        defined: false,
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
        message: 'Plan store refused the write',
      }),
    });
  };

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await session.page.route(`**/channels/${nominal.channel.id}/output-plan`, failWrite);

    const removeOutput = UI.removeOutputButton('Series plan');
    await session.page.getByRole(removeOutput.role, { name: removeOutput.name }).click();
    const toast = session.page.getByTestId(TID.toastItem).last();
    await expect(toast).toHaveAttribute('data-status', 'error');
    await session.page.waitForTimeout(400);

    // The page's last control: the last focusable inside the app's own main region. The toast region
    // is portalled to `body`, so scoping to `main` keeps the toast's own dismiss button out of the
    // "page control" set the assertion is about.
    const pageMain = session.page.getByRole('main');
    const lastControl = pageMain
      .locator(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
      )
      .last();

    await lastControl.scrollIntoViewIfNeeded();
    await lastControl.focus();
    await expect(lastControl).toBeFocused();

    // Focusing the page's last control with the toast open: the control stays visible rather than
    // hidden under it.
    const boxFocus = await lastControl.boundingBox();
    expect(boxFocus).not.toBeNull();
    const viewport = session.page.viewportSize();
    expect(viewport).not.toBeNull();
    expect(boxFocus!.y + boxFocus!.height).toBeLessThanOrEqual(viewport!.height + 1);
    await expect(lastControl).toBeFocused();

    const toastBox = await toast.boundingBox();
    expect(toastBox).not.toBeNull();
    const overlapsToast =
      boxFocus!.x < toastBox!.x + toastBox!.width &&
      boxFocus!.x + boxFocus!.width > toastBox!.x &&
      boxFocus!.y < toastBox!.y + toastBox!.height &&
      boxFocus!.y + boxFocus!.height > toastBox!.y;
    expect(
      overlapsToast,
      'the page last control stays visible, not under the open page toast',
    ).toBe(false);

    // This test provokes one deliberate 500; its console line is the only error allowed.
    const unexpectedErrors = session.errors.filter(
      (error) =>
        !error.startsWith(
          'console.error: Failed to load resource: the server responded with a status of 500',
        ),
    );
    expect(unexpectedErrors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-C4] hovering a page toast still pauses its auto-close, and it closes once the pointer leaves', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);
  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    // A page-level success toast without its own action: `Undo` raises `Output created` (the remove
    // itself is the explicit write; a gate change is a passive submit and raises nothing, `D18`).
    const removeSeriesPlan = UI.removeOutputButton('Series plan');
    await session.page.getByRole(removeSeriesPlan.role, { name: removeSeriesPlan.name }).click();
    const removed = session.page.getByTestId(TID.toastItem).last();
    await expect(removed).toHaveAttribute('data-status', 'success');
    await removed.getByRole(UI.toastUndoButton.role, { name: UI.toastUndoButton.name }).click();
    const success = session.page.getByTestId(TID.toastItem).last();
    await expect(success).toHaveAttribute('data-status', 'success');
    await expect(success).toContainText('Output created');
    await session.page.waitForTimeout(400);

    // Hover still pauses auto-close: the toast is still there well past its 5s window while hovered.
    await success.hover();
    await session.page.waitForTimeout(6000);
    await expect(success).toBeVisible();

    await session.page.mouse.move(0, 0);
    // Once the pointer leaves, the countdown restarts and the toast closes on its own.
    await expect(success).toHaveCount(0, { timeout: 15_000 });

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-B4] mobile AppShell header children are vertically centred within 2px at 320 and 375', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [findContext('CTX-01'), findContext('CTX-06')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
      await expectHeaderAligned(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expectHeaderAligned(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-G1] EntityHeader actions below sm are left-aligned in one wrapping row at 375', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-06'); // 375x667
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    const title = session.page.getByRole(UI.channelDetailHeading(nominal.channel.name).role, {
      level: 1,
      name: UI.channelDetailHeading(nominal.channel.name).name,
    });
    const editBtn = session.page.getByRole(UI.editChannelButton.role, {
      name: UI.editChannelButton.name,
    });
    const deleteId = UI.deleteEntityButton('channel');
    const deleteBtn = session.page.getByRole(deleteId.role, { name: deleteId.name });

    const [titleBox, editBox, moreBox] = await Promise.all([
      title.boundingBox(),
      editBtn.boundingBox(),
      deleteBtn.boundingBox(),
    ]);
    expect(titleBox).not.toBeNull();
    expect(editBox).not.toBeNull();
    expect(moreBox).not.toBeNull();

    // Below sm, Edit channel and the inline Delete channel… icon sit on one horizontal row.
    const editCenterY = editBox!.y + editBox!.height / 2;
    const moreCenterY = moreBox!.y + moreBox!.height / 2;
    expect(
      Math.abs(editCenterY - moreCenterY),
      `Edit channel (y=${Math.round(editCenterY)}) and Delete channel… (y=${Math.round(moreCenterY)}) must sit on one row at 375px`,
    ).toBeLessThanOrEqual(2);
    expect(moreBox!.x).toBeGreaterThanOrEqual(editBox!.x + editBox!.width);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-D5] headings, dialog titles, and UI buttons use sentence case on /channels, /channels/$id, and open modals', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await session.page.goto('/channels');
    await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: /channels`);

    await session.page
      .getByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name })
      .first()
      .click();
    const newModal = session.page.getByRole(UI.newChannelModal.role, {
      name: UI.newChannelModal.name,
    });
    await expect(newModal).toBeVisible();
    await drawerEntered(newModal);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: NewChannelModal`);
    await session.page.keyboard.press('Escape');
    await expect(newModal).toHaveCount(0);

    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: /channels/$id`, {
      ignoreTexts: [nominal.channel.name],
    });

    const editModal = await openEditChannelModal(session.page);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: EditChannelModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(editModal).toHaveCount(0);

    await session.page
      .getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name })
      .click();
    const addModal = session.page.getByRole(UI.addOutputModal.role, {
      name: UI.addOutputModal.name,
    });
    await expect(addModal).toBeVisible();
    await drawerEntered(addModal);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: AddOutputModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(addModal).toHaveCount(0);

    await session.page
      .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      })
      .click();
    const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    await drawerEntered(fieldsModal);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: EditFieldsModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(fieldsModal).toHaveCount(0);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-H2] [REQ-channel-036.S2] Timeline bullets, icon-label pairs, and output row columns align within ±1px at 768 and 1440 in light and dark', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-07'), // 768 light nominal
    findContext('CTX-08'), // 768 dark stress
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-11'), // 1440 dark nominal
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await openChannelDetail(session.page, target.id, target.name);
      await expectAlignment(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H3] [REQ-channel-036.S1] status dots, CategoryText, actor icons, and the per-step review switch use distinct token forms across light and dark', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-01'), // 320 light stress
    findContext('CTX-02'), // 320 dark nominal
    findContext('CTX-07'), // 768 light nominal
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-11'), // 1440 dark nominal
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectTokenForms(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expectTokenForms(session.page, `${formatContext(ctx)} :: /channels/$id`, {
        expectDetailTokens: true,
      });

      if (ctx.id === 'CTX-10') {
        const removeProducing = await withActivityOverlay(
          session.page,
          target.id,
          PRODUCING_ACTIVITY,
        );
        try {
          await session.page.reload();
          await expect(session.page.getByTestId(TID.entityStatusBadge)).toHaveText('Producing');
          await expectTokenForms(session.page, `${formatContext(ctx)} :: Producing pulse active`, {
            expectDetailTokens: true,
            reducedMotion: false,
          });

          await session.page.emulateMedia({ reducedMotion: 'reduce' });
          await expectTokenForms(
            session.page,
            `${formatContext(ctx)} :: Producing pulse disabled under reduced motion`,
            { expectDetailTokens: true, reducedMotion: true },
          );
          await session.page.emulateMedia({ reducedMotion: 'no-preference' });
        } finally {
          await removeProducing();
        }
      }

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H4] [REQ-channel-035.S1] InfoTip triggers open on deliberate activation without hover-only tooltips', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(120_000);
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [findContext('CTX-10'), findContext('CTX-11')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
      await expectExplainTooltips(session.page, `${formatContext(ctx)} :: /channels`, {
        includeInfoTips: false,
      });

      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expectExplainTooltips(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H5] [REQ-channel-033.S1] [REQ-channel-033.S2] [REQ-channel-033.S3] profile header displays identity, all channel fields, Add value focus jump, InfoTip, and overflow delete menu', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    language: 'English',
    description: 'Plain-English breakdowns of public filings.',
  });
  const saved = await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    {
      key: 'target-audience',
      label: 'Target audience',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Who every episode is written for.',
      givenTo: [],
    },
    {
      key: 'disclaimer-tagline',
      label: 'Disclaimer tagline',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Read verbatim at the end of every episode.',
      givenTo: [],
    },
    {
      key: 'house-tone',
      label: 'House tone',
      kind: 'text',
      filledBy: 'owner',
      instruction: '',
      givenTo: [],
    },
    {
      label: 'Sponsor policy',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Which sponsors the channel accepts.',
      givenTo: [],
    },
  ]);
  await channelsApi.setFieldValues(
    channel.id,
    {
      'target-audience': 'Retail investors, 25-40.',
      'disclaimer-tagline': 'Not financial advice.',
      'house-tone': 'Calm and analytical.',
    },
    'channel',
  );
  expect(saved.fieldDefinitions.filter((d) => d.level === 'channel' && !d.removed)).toHaveLength(4);

  const contexts = [
    findContext('CTX-01'), // 320 light
    findContext('CTX-04'), // 375 dark
    findContext('CTX-10'), // 1440 light
    findContext('CTX-11'), // 1440 dark
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, channel.id, channel.name);
      await expectEntityProfileHeader(session.page, `${formatContext(ctx)} :: profile header`, {
        channelName: channel.name,
        expectedDescription: 'Plain-English breakdowns of public filings.',
        expectedFieldLabels: [
          'Target audience',
          'Disclaimer tagline',
          'House tone',
          'Sponsor policy',
        ],
        unsetFieldLabel: 'Sponsor policy',
        checkInlineDelete: true,
      });
      await expectAllStateOracles(session.page, ctx, 'profile header verified');
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-026.S8] /channels and /channels/$id have no clipped text and aligned output rows at 768 and 800 beside the desktop navbar', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  for (const ctx of NAVBAR_EDGE_CONTEXTS) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expect(session.page.getByTestId(TID.appNavbar)).toBeVisible();
      await expectNoClippedText(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expect(session.page.getByTestId(TID.appNavbar)).toBeVisible();
      await expectNoClippedText(session.page, `${formatContext(ctx)} :: /channels/$id`);
      await expectAlignment(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-033.S4] profile header keeps a wide identity column and one-line name at 768 and 800', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    language: 'English',
    description: 'Plain-English breakdowns of public filings.',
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
      key: 'disclaimer-tagline',
      label: 'Disclaimer tagline',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Spoken at the end of every episode.',
      givenTo: [],
    },
    {
      key: 'house-tone',
      label: 'House tone',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'How the narrator sounds.',
      givenTo: [],
    },
    {
      label: 'Sponsor policy',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Which sponsors the channel accepts.',
      givenTo: [],
    },
  ]);

  for (const ctx of NAVBAR_EDGE_CONTEXTS) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, channel.id, channel.name);
      await expectProfileIdentityFits(session.page, `${formatContext(ctx)} :: profile header`, {
        channelName: channel.name,
        maxHeadingLines: 1,
      });
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-036.S4] nothing renders under the 12.5px type floor on /channels, /channels/$id, and open modals across light and dark', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-05'), // 375 light nominal
    findContext('CTX-04'), // 375 dark stress
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-11'), // 1440 dark nominal
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: /channels/$id`);

      const editModal = await openEditChannelModal(session.page);
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: EditChannelModal`);
      await session.page.keyboard.press('Escape');
      await expect(editModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await drawerEntered(fieldsModal);
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: EditFieldsModal`);
      await session.page.keyboard.press('Escape');
      await expect(fieldsModal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C6] clickable controls answer with cursor pointer, @media (hover: hover) change, and pressed :active state', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  const desktopCtx = findContext('CTX-10');
  const session = await openContextPage(browser, desktopCtx);

  try {
    await session.page.goto('/channels');
    const supportsHover = await session.page.evaluate(
      () => window.matchMedia('(hover: hover)').matches,
    );
    expect(supportsHover).toBe(true);

    // 1. ClickableCard on /channels
    await expectPointerFeedback(
      session.page,
      channelCard(session.page, nominal.channel.name),
      'ClickableCard on /channels',
    );

    // 2. IconAction (Toggle colour scheme) in header
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.colorSchemeToggle.role, { name: UI.colorSchemeToggle.name }),
      'IconAction (Toggle colour scheme)',
    );

    // 3. NavLink (Jobs) in AppShell.Navbar
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.navJobsLink.role, { name: UI.navJobsLink.name }),
      'NavLink (Jobs)',
      { checkPressedTransform: false },
    );

    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    // 4. Button (Edit channel & Add output)
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
      'Button (Edit channel)',
    );
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }),
      'Button (Add output)',
    );

    // 5. ActorChip, InfoTip, and the header's inline destructive IconAction
    await expectPointerFeedback(
      session.page,
      outputItem(session.page, 'Series plan').getByTestId(TID.actorChip),
      'ActorChip (output approver)',
    );
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.deleteEntityButton('channel').role, {
        name: UI.deleteEntityButton('channel').name,
      }),
      'IconAction (Delete channel…)',
    );
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.productionPlanInfoButton.role, {
        name: UI.productionPlanInfoButton.name,
      }),
      'InfoTip (Production plan)',
    );
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      }),
      'Button (Edit fields)',
    );

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-D3] error alerts and error toasts state what failed and the server reason with no generic fallback copy', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const apiUrl = e2eSlot().apiUrl;

  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    // 1. /channels list load error alert states what failed + exact server reason.
    const listReason = 'Channels database unreachable';
    const failList = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          defined: false,
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: listReason,
        }),
      });
    };
    await session.page.route(`${apiUrl}/channels`, failList);
    try {
      await session.page.goto('/channels');
      const alert = session.page.getByTestId(TID.channelsLoadErrorAlert);
      await expect(alert).toBeVisible();
      await expect(alert).toHaveAttribute('role', 'alert');
      const text = (await alert.innerText()).trim();
      expect(text).toContain('Failed to load channels');
      expect(text).toContain(listReason);
      expect(text).not.toMatch(/something went wrong/i);
    } finally {
      await session.page.unroute(`${apiUrl}/channels`, failList);
    }

    // 2. /channels/$id load error alert states what failed + exact server reason.
    const detailReason = 'Channel storage offline';
    const failDetail = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          defined: false,
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: detailReason,
        }),
      });
    };
    await session.page.route(`${apiUrl}/channels/${nominal.channel.id}`, failDetail);
    try {
      await session.page.goto(`/channels/${nominal.channel.id}`);
      const alert = session.page.getByTestId(TID.channelLoadErrorAlert);
      await expect(alert).toBeVisible();
      await expect(alert).toHaveAttribute('role', 'alert');
      const text = (await alert.innerText()).trim();
      expect(text).toContain('Failed to load channel');
      expect(text).toContain(detailReason);
      expect(text).not.toMatch(/something went wrong/i);
    } finally {
      await session.page.unroute(`${apiUrl}/channels/${nominal.channel.id}`, failDetail);
    }

    // 3. Async mutation error toast states what failed + exact server reason and stays until dismissed.
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    const writeReason = 'Upstream plan store rejected write';
    const failWrite = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          defined: false,
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: writeReason,
        }),
      });
    };
    await session.page.route(`**/channels/${nominal.channel.id}/output-plan`, failWrite);
    try {
      await stepPauseToggle(session.page, 'Script').click();

      const errorToast = session.page
        .getByRole(UI.toastRegion.role)
        .getByTestId(TID.toastItem)
        .last();
      await expect(errorToast).toBeVisible();
      await expect(errorToast).toHaveAttribute('data-status', 'error');

      // A passive submit speaks only when it fails: one persistent `Changes not saved: <reason>`.
      const toastText = (await errorToast.innerText()).trim();
      expect(toastText).toContain('Changes not saved');
      expect(toastText).toContain(writeReason);
      expect(toastText).not.toMatch(/something went wrong/i);
      await expect(session.page.getByTestId(TID.toastItem)).toHaveCount(1);

      await session.page.waitForTimeout(500);
      await expect(errorToast).toBeVisible();

      await errorToast
        .getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name })
        .click();
      await expect(errorToast).toHaveCount(0);
    } finally {
      await session.page.unroute(`**/channels/${nominal.channel.id}/output-plan`, failWrite);
    }
  } finally {
    await session.close();
  }
});

test('[UIC-E4] every status Badge carries visible text alongside colour on /channels and /channels/$id', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [findContext('CTX-10'), findContext('CTX-02')]) {
    const session = await openContextPage(browser, ctx);
    const observedLabels = new Set<string>();

    try {
      // 1. /channels list: Ready and Setup cards both render readable text badges.
      await session.page.goto('/channels');
      const readyCardBadge = channelCard(session.page, nominal.channel.name).getByTestId(
        TID.entityStatusBadge,
      );
      const setupCardBadge = channelCard(session.page, nominal.setupChannel.name).getByTestId(
        TID.entityStatusBadge,
      );
      await expectStatusBadgeHasVisibleText(
        readyCardBadge,
        'Ready',
        'ready',
        `${formatContext(ctx)} :: /channels Ready`,
      );
      await expectStatusBadgeHasVisibleText(
        setupCardBadge,
        'Setup',
        'setup',
        `${formatContext(ctx)} :: /channels Setup`,
      );
      observedLabels.add((await readyCardBadge.innerText()).trim());
      observedLabels.add((await setupCardBadge.innerText()).trim());

      // 2. /channels/$id: Ready, Setup (+ plan problem badge), Needs you, and Producing all carry visible text.
      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expectStatusBadgeHasVisibleText(
        session.page.getByTestId(TID.entityStatusBadge),
        'Ready',
        'ready',
        `${formatContext(ctx)} :: /channels/$id Ready`,
      );

      const removeWaiting = await withActivityOverlay(
        session.page,
        nominal.channel.id,
        WAITING_ACTIVITY,
      );
      try {
        await session.page.reload();
        const needsYouBadge = session.page.getByTestId(TID.entityStatusBadge);
        await expectStatusBadgeHasVisibleText(
          needsYouBadge,
          'Needs you',
          'needs-you',
          `${formatContext(ctx)} :: /channels/$id Needs you`,
        );
        observedLabels.add((await needsYouBadge.innerText()).trim());
      } finally {
        await removeWaiting();
      }

      const removeProducing = await withActivityOverlay(
        session.page,
        nominal.channel.id,
        PRODUCING_ACTIVITY,
      );
      try {
        await session.page.reload();
        const producingBadge = session.page.getByTestId(TID.entityStatusBadge);
        await expectStatusBadgeHasVisibleText(
          producingBadge,
          'Producing',
          'producing',
          `${formatContext(ctx)} :: /channels/$id Producing`,
        );
        observedLabels.add((await producingBadge.innerText()).trim());
      } finally {
        await removeProducing();
      }

      await openChannelDetail(session.page, nominal.setupChannel.id, nominal.setupChannel.name);
      await expectStatusBadgeHasVisibleText(
        session.page.getByTestId(TID.entityStatusBadge),
        'Setup',
        'setup',
        `${formatContext(ctx)} :: /channels/$id Setup`,
      );
      const problemBadge = session.page.getByTestId(TID.planProblemBadge);
      await expectStatusBadgeHasVisibleText(
        problemBadge,
        'No outputs',
        'failed',
        `${formatContext(ctx)} :: /channels/$id planProblemBadge`,
      );

      // Every derived status has its own distinct visible word — colour is never the sole indicator.
      expect([...observedLabels].sort()).toEqual(['Needs you', 'Producing', 'Ready', 'Setup']);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-F5] Toggle colour scheme switches instantly, survives reload, and reloads without flashing the wrong scheme', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await seedNominalProfile(channelsApi);

  // Direction 1: OS dark -> toggle to light -> reload under OS dark must stay light with zero dark flash.
  const darkOsContext = await browser.newContext({
    baseURL: e2eSlot().webUrl,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
  });
  try {
    const page = await darkOsContext.newPage();
    await page.goto('/channels');
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeVisible();

    const beforeToggle = await readPaintedScheme(page);
    expect(beforeToggle.scheme).toBe('dark');
    expect(luminance(beforeToggle.body)).toBeLessThan(0.2);

    await page.getByRole(UI.colorSchemeToggle.role, { name: UI.colorSchemeToggle.name }).click();
    await expect.poll(async () => (await readPaintedScheme(page)).scheme).toBe('light');

    const afterToggle = await readPaintedScheme(page);
    expect(afterToggle.body).toBe(afterToggle.expectedBody);
    expect(luminance(afterToggle.body)).toBeGreaterThan(0.8);
    expect(afterToggle.stored).toBe('light');

    await trackSchemeTransitions(page);
    await page.reload();
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeVisible();

    const reloaded = await readPaintedScheme(page);
    expect(reloaded.scheme).toBe('light');
    expect(reloaded.body).toBe(reloaded.expectedBody);
    expect(luminance(reloaded.body)).toBeGreaterThan(0.8);
    expect(reloaded.stored).toBe('light');

    const history = await readSchemeHistory(page);
    expect(history).toEqual(['light']);
  } finally {
    await darkOsContext.close();
  }

  // Direction 2: OS light -> toggle to dark -> reload under OS light must stay dark with zero light flash.
  const lightOsContext = await browser.newContext({
    baseURL: e2eSlot().webUrl,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
  });
  try {
    const page = await lightOsContext.newPage();
    await page.goto('/channels');
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeVisible();

    await page.getByRole(UI.colorSchemeToggle.role, { name: UI.colorSchemeToggle.name }).click();
    await expect.poll(async () => (await readPaintedScheme(page)).scheme).toBe('dark');

    const afterToggle = await readPaintedScheme(page);
    expect(afterToggle.body).toBe(afterToggle.expectedBody);
    expect(luminance(afterToggle.body)).toBeLessThan(0.2);
    expect(afterToggle.stored).toBe('dark');

    await trackSchemeTransitions(page);
    await page.reload();
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeVisible();

    const reloaded = await readPaintedScheme(page);
    expect(reloaded.scheme).toBe('dark');
    expect(reloaded.body).toBe(reloaded.expectedBody);
    expect(luminance(reloaded.body)).toBeLessThan(0.2);
    expect(reloaded.stored).toBe('dark');

    const history = await readSchemeHistory(page);
    expect(history).toEqual(['dark']);
  } finally {
    await lightOsContext.close();
  }
});

test('[UIC-F6] with no saved choice OS dark and light preferences are respected on first load with no wrong-scheme flash', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await seedNominalProfile(channelsApi);

  // 1. OS dark, fresh storage -> loads dark without flashing light and leaves localStorage unset.
  const darkContext = await browser.newContext({
    baseURL: e2eSlot().webUrl,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
  });
  try {
    const page = await darkContext.newPage();
    await trackSchemeTransitions(page);
    await page.goto('/channels');
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeVisible();

    const painted = await readPaintedScheme(page);
    expect(painted.stored).toBeNull();
    expect(painted.scheme).toBe('dark');
    expect(painted.body).toBe(painted.expectedBody);
    expect(luminance(painted.body)).toBeLessThan(0.2);

    const history = await readSchemeHistory(page);
    expect(history).toEqual(['dark']);
  } finally {
    await darkContext.close();
  }

  // 2. OS light, fresh storage -> loads light without flashing dark and leaves localStorage unset.
  const lightContext = await browser.newContext({
    baseURL: e2eSlot().webUrl,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
  });
  try {
    const page = await lightContext.newPage();
    await trackSchemeTransitions(page);
    await page.goto('/channels');
    await expect(
      page.getByRole(UI.channelsPageHeading.role, { level: 1, name: UI.channelsPageHeading.name }),
    ).toBeVisible();

    const painted = await readPaintedScheme(page);
    expect(painted.stored).toBeNull();
    expect(painted.scheme).toBe('light');
    expect(painted.body).toBe(painted.expectedBody);
    expect(luminance(painted.body)).toBeGreaterThan(0.8);

    const history = await readSchemeHistory(page);
    expect(history).toEqual(['light']);
  } finally {
    await lightContext.close();
  }
});

test('[REQ-channel-035.S3] zero helper or explainer paragraphs sit in the page flow on /channels and /channels/$id', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    // Empty /channels: zero explainer paragraphs in flow.
    await session.page.goto('/channels');
    await expect(session.page.getByTestId(TID.channelsEmptyState)).toBeVisible();
    await expect(session.page.getByText(/Create your first channel|Get started by/i)).toHaveCount(
      0,
    );

    const nominal = await seedNominalProfile(channelsApi);
    await session.page.reload();
    await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();

    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    // Detail page must carry consequences via sentence controls, tooltips, InfoTip popovers, and
    // toasts — never inline explainer paragraphs in the card flow.
    await expect(
      session.page.getByRole(UI.productionPlanInfoButton.role, {
        name: UI.productionPlanInfoButton.name,
      }),
    ).toBeVisible();
    await expect(
      session.page.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
        name: UI.seriesEpisodeFieldsInfoButton.name,
      }),
    ).toBeVisible();
    await expect(session.page.getByText(/If an output fails its checks/i)).toHaveCount(0);
    await expect(
      session.page.getByText(
        /Toggle whether episodes wait|Drag outputs to change production order|Add custom fields below/i,
      ),
    ).toHaveCount(0);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[REQ-channel-026.S7] a dark OS paints /channels dark until the owner switches to light', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  const overviewCard = page.getByRole(UI.channelCardSelectButton('Anon Analyst').role, {
    name: UI.channelCardSelectButton('Anon Analyst').name,
  });

  // No saved choice and an OS that prefers dark: the pre-paint script must land on dark before React
  // paints, so the page never flashes light.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/channels');
  await expect(overviewCard).toBeVisible();

  const dark = await readPaintedScheme(page);
  expect(dark.stored).toBeNull();
  expect(dark.scheme).toBe('dark');
  expect(dark.body).toBe(dark.expectedBody);
  expect(luminance(dark.body)).toBeLessThan(0.2);

  // The toggle switches at once, and Mantine stores the choice.
  await page.getByRole('button', { name: UI.colorSchemeToggle.name }).click();
  await expect.poll(async () => (await readPaintedScheme(page)).scheme).toBe('light');

  const light = await readPaintedScheme(page);
  expect(light.body).toBe(light.expectedBody);
  expect(light.body).not.toBe(dark.body);
  expect(luminance(light.body)).toBeGreaterThan(0.8);
  expect(light.stored).toBe('light');

  // The stored light choice outranks the OS preference on the next load, so a dark OS no longer wins.
  await page.reload();
  await expect(overviewCard).toBeVisible();
  const reloaded = await readPaintedScheme(page);
  expect(reloaded.scheme).toBe('light');
  expect(reloaded.body).toBe(light.body);
});

test('[REQ-channel-026.S7] the page holds no light surface when it renders dark', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  const detailHeading = UI.channelDetailHeading(channel.name);
  await page.emulateMedia({ colorScheme: 'dark' });

  const overviewCard = page.getByRole(UI.channelCardSelectButton(channel.name).role, {
    name: UI.channelCardSelectButton(channel.name).name,
  });
  const routes = [
    { path: '/channels', ready: overviewCard },
    {
      path: `/channels/${channel.id}`,
      ready: page.getByRole('heading', { level: 1, name: detailHeading.name }),
    },
  ];

  for (const route of routes) {
    await page.goto(route.path);
    await expect(route.ready).toBeVisible();

    const painted = await readPaintedScheme(page);
    expect(painted.scheme).toBe('dark');

    // A dark page must not paint a light *surface*: the legacy stylesheet used to give cards,
    // buttons and the header `#ffffff` whatever the scheme, which is the light-on-light defect. The
    // check looks at boxes big enough to be a surface, so an icon's white stroke (the burger's lines
    // are 2px tall) never counts as one.
    const surfaces = await page.evaluate(() => {
      const probe = document.createElement('div');
      const read = (value: string): string => {
        probe.style.backgroundColor = value;
        document.body.append(probe);
        const paintedBackground = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return paintedBackground;
      };
      const lightTokens = ['white', 'gray-0', 'gray-1', 'gray-2', 'gray-3'].map((name) =>
        read(`var(--mantine-color-${name})`),
      );

      return [
        ...new Set(
          [...document.querySelectorAll('body *')]
            .filter((element) => {
              const rect = element.getBoundingClientRect();
              return rect.width * rect.height >= 2000;
            })
            .map((element) => getComputedStyle(element).backgroundColor)
            .filter((background) => background !== 'rgba(0, 0, 0, 0)'),
        ),
      ].filter((background) => lightTokens.includes(background));
    });

    expect(surfaces, `${route.path} paints a light surface while the scheme is dark`).toEqual([]);
  }
});

test('[REQ-channel-036.S3] Studio desk fonts, distinct ground vs card surface, and AA contrast hold in light and dark', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });

    for (const route of [
      {
        path: '/channels',
        cardTestId: TID.channelCard,
        headingName: UI.channelsPageHeading.name,
      },
      {
        path: `/channels/${channel.id}`,
        cardTestId: TID.sectionCard,
        headingName: channel.name,
      },
    ]) {
      await page.goto(route.path);
      const heading = page.getByRole('heading', { level: 1, name: route.headingName });
      await expect(heading).toBeVisible();
      await expect(page.getByTestId(route.cardTestId).first()).toBeVisible();

      const typographyAndSurfaces = await page.evaluate((cardId) => {
        const h1 =
          document.querySelector('[role="heading"][aria-level="1"]') ??
          (() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
            let n = walker.nextNode();
            while (n) {
              if ((n as HTMLElement).tagName === 'H1') return n as HTMLElement;
              n = walker.nextNode();
            }
            return null;
          })();
        const main = (() => {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
          let n = walker.nextNode();
          while (n) {
            if ((n as HTMLElement).tagName === 'MAIN') return n as HTMLElement;
            n = walker.nextNode();
          }
          return document.body;
        })();
        const card = document.querySelector(`[data-testid="${cardId}"]`) as HTMLElement | null;
        const mainBg = getComputedStyle(main).backgroundColor;
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        const groundBg =
          mainBg && mainBg !== 'rgba(0, 0, 0, 0)' && mainBg !== 'transparent' ? mainBg : bodyBg;

        return {
          h1Font: h1 ? getComputedStyle(h1).fontFamily : '',
          bodyFont: getComputedStyle(document.body).fontFamily,
          groundBg,
          cardBg: card ? getComputedStyle(card).backgroundColor : '',
        };
      }, route.cardTestId);

      expect(
        typographyAndSurfaces.h1Font,
        `${scheme} ${route.path}: h1 must use Bricolage Grotesque`,
      ).toMatch(/Bricolage Grotesque/i);
      expect(
        typographyAndSurfaces.bodyFont,
        `${scheme} ${route.path}: body must use Instrument Sans`,
      ).toMatch(/Instrument Sans/i);
      expect(
        typographyAndSurfaces.groundBg,
        `${scheme} ${route.path}: page ground must differ from raised card surface`,
      ).not.toBe(typographyAndSurfaces.cardBg);

      await expectAxeClean(page, `[REQ-channel-036.S3] ${scheme} ${route.path}`);
    }
  }
});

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

test('[UIC-A6] [UIC-B2] [UIC-B3] desktop and mobile EditChannelModal keeps footer visible and ellipsises long labels at rest', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);
  const contexts = [
    findContext('CTX-05'), // 375x667 light stress
    findContext('CTX-10'), // 1440x900 light stress
  ];
  const failures: string[] = [];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      const modal = await openEditChannelModal(session.page);

      const names = await modal
        .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
        .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
      expect(names).toContain(STRESS_LONG_FIELD_LABEL);

      // Long field labels rest on one line with overflow-only ellipsis at both mobile and desktop widths.
      try {
        await expectAttributeLabelsReadable(
          session.page,
          `${formatContext(ctx)} :: EditChannelModal stress`,
        );
      } catch (err) {
        failures.push(err instanceof Error ? err.message : String(err));
      }

      // 2. Clean open & conflict footer visibility on desktop `stress` (1440x900).
      if (ctx.id === 'CTX-10') {
        try {
          await expectModalFooterVisible(
            session.page,
            `${formatContext(ctx)} :: EditChannelModal stress`,
          );
        } catch (err) {
          failures.push(err instanceof Error ? err.message : String(err));
        }

        const firstDesc = modal.getByRole(UI.attributeDescriptionInput('Target Audience').role, {
          name: UI.attributeDescriptionInput('Target Audience').name,
          exact: true,
        });
        await firstDesc.fill('Updated definition while another tab edits definitions');

        const latest = await channelsApi.get(stress.channel.id);
        const activeChannelDefs = latest.fieldDefinitions
          .filter((d) => d.level === 'channel' && !d.removed)
          .map((d) => ({
            key: d.key,
            label: d.key === 'target-audience' ? 'Target Audience Updated' : d.label,
            kind: d.kind,
            filledBy: d.filledBy,
            instruction: d.instruction,
            givenTo: d.givenTo,
          }));
        await channelsApi.setFieldDefinitions(stress.channel.id, 'channel', activeChannelDefs);

        const saveBtn = modal.getByRole(UI.saveChannelChangesButton.role, {
          name: UI.saveChannelChangesButton.name,
        });
        await saveBtn.click();

        await expect(
          modal.getByRole(UI.fieldsChangedAlert.role, { name: UI.fieldsChangedAlert.name }),
        ).toBeVisible();
        const modalRoot = session.page.getByTestId(TID.modalViewportRoot);
        if (await modalRoot.count())
          await modalRoot.evaluate((el) => {
            el.scrollTop = 0;
          });
        try {
          await expectModalFooterVisible(
            session.page,
            `${formatContext(ctx)} :: EditChannelModal stress conflict`,
          );
        } catch (err) {
          failures.push(err instanceof Error ? err.message : String(err));
        }
        const unexpectedErrors = session.errors.filter((err) => !err.includes('409 (Conflict)'));
        expect(unexpectedErrors).toEqual([]);
      } else {
        expect(session.errors).toEqual([]);
      }
    } finally {
      await session.close();
    }
  }

  expect(failures, failures.join('\n\n')).toEqual([]);
});

test('[UIC-F4] [UIC-D5] routes set exact All-in-One Studio document titles including job detail and channel rename, with zero 404 asset errors', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);
  const apiUrl = e2eSlot().apiUrl;
  let createdRunId: string | undefined;

  try {
    await session.page.goto('/');
    await expect(
      session.page.getByRole(UI.navJobsLink.role, { name: UI.navJobsLink.name }),
    ).toBeVisible();
    await expectDocumentTitleAndNo404s(session.page, `${formatContext(ctx)} :: /`, {
      expectedTitle: 'Jobs \u2014 All-in-One Studio',
      errors: session.errors,
    });

    await session.page.goto('/jobs');
    await expect(
      session.page.getByRole(UI.navJobsLink.role, { name: UI.navJobsLink.name }),
    ).toBeVisible();
    await expectDocumentTitleAndNo404s(session.page, `${formatContext(ctx)} :: /jobs`, {
      expectedTitle: 'Jobs \u2014 All-in-One Studio',
      errors: session.errors,
    });

    const createJobRes = await session.page.request.post(`${apiUrl}/jobs`, {
      data: { prompt: 'Verify per-route job detail title' },
    });
    expect(createJobRes.ok()).toBe(true);
    const createdJob = (await createJobRes.json()) as { runId: string };
    createdRunId = createdJob.runId;

    const getJobRes = await session.page.request.get(`${apiUrl}/jobs/${createdRunId}`);
    expect(getJobRes.ok()).toBe(true);
    const jobRecord = (await getJobRes.json()) as { runId: string; prompt: string; label?: string };
    const jobTitleSubject =
      typeof jobRecord.label === 'string' && jobRecord.label.trim().length > 0
        ? jobRecord.label.trim()
        : 'Job';

    await session.page.goto(`/jobs/${createdRunId}`);
    await expect(
      session.page.getByRole('heading', { level: 1, name: jobRecord.prompt }),
    ).toBeVisible();
    await expectDocumentTitleAndNo404s(session.page, `${formatContext(ctx)} :: /jobs/$runId`, {
      expectedTitle: `${jobTitleSubject} \u2014 All-in-One Studio`,
      errors: session.errors,
    });

    await session.page.goto('/channels');
    await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
    await expectDocumentTitleAndNo404s(session.page, `${formatContext(ctx)} :: /channels`, {
      expectedTitle: 'Channels \u2014 All-in-One Studio',
      errors: session.errors,
    });

    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await expectDocumentTitleAndNo404s(session.page, `${formatContext(ctx)} :: /channels/$id`, {
      expectedTitle: `${nominal.channel.name} \u2014 All-in-One Studio`,
      errors: session.errors,
    });

    const renamedChannel = `${nominal.channel.name} Renamed`;
    const modal = await openEditChannelModal(session.page);
    await modal
      .getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name })
      .fill(renamedChannel);
    await modal
      .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
      .click();
    await expect(toastContaining(session.page, 'Channel saved')).toBeVisible();
    await session.page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(
      session.page
        .getByRole(UI.appHeader.role)
        .getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name }),
    ).toHaveValue(renamedChannel);
    await expectDocumentTitleAndNo404s(
      session.page,
      `${formatContext(ctx)} :: /channels/$id after rename`,
      {
        expectedTitle: `${renamedChannel} \u2014 All-in-One Studio`,
        errors: session.errors,
      },
    );
  } finally {
    if (createdRunId) {
      await session.page.request.post(`${apiUrl}/jobs/${createdRunId}/cancel`).catch(() => {});
    }
    await session.close();
  }
});

test('[UIC-E2] AttributeTable + Add field focus ring inside EditChannelModal and EditFieldsModal is not clipped by overflow hidden', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10'); // 1440x900 light
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    const editModal = await openEditChannelModal(session.page);
    await expectFocusNotObscured(
      session.page,
      `${formatContext(ctx)} :: EditChannelModal focus ring`,
    );
    await session.page.keyboard.press('Escape');
    await expect(editModal).toHaveCount(0);

    await session.page
      .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      })
      .click();
    const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    await drawerEntered(fieldsModal);
    await expectFocusNotObscured(
      session.page,
      `${formatContext(ctx)} :: EditFieldsModal focus ring`,
    );
    await session.page.keyboard.press('Escape');
    await expect(fieldsModal).toHaveCount(0);
  } finally {
    await session.close();
  }
});

test('[UIC-A6] mobile EditChannelModal in nominal profile keeps sticky footer actions visible without scrolling', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-02'); // 320x640 dark nominal
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    const modal = await openEditChannelModal(session.page);
    await expectModalFooterVisible(
      session.page,
      `${formatContext(ctx)} :: EditChannelModal nominal`,
    );
    await session.page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  } finally {
    await session.close();
  }
});

test('[UIC-B2] [UIC-B3] desktop EditChannelModal in nominal profile keeps attribute field labels unclipped', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-11'); // 1440x900 dark nominal
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    const modal = await openEditChannelModal(session.page);
    await expectAttributeLabelsReadable(
      session.page,
      `${formatContext(ctx)} :: EditChannelModal nominal`,
    );
    await session.page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  } finally {
    await session.close();
  }
});

test('[UIC-B3] [UIC-B4] stress /channels/$id wraps unbroken URL description and field values at 320px', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);
  const ctx = findContext('CTX-01'); // 320x640 light stress
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
    await expectReflow(session.page, `${formatContext(ctx)} :: /channels/$id wrap`);
    await expectNoClippedText(session.page, `${formatContext(ctx)} :: /channels/$id wrap`);
    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[REQ-channel-027.S3][UIC-E6] hovering detail controls never opens a layer', async ({
  page,
  channelsApi,
}) => {
  // The walk hovers every visible control one by one and waits out the tooltip delay each time.
  // D12 doubled the icon controls on each output row (pencil + trash beside the grip), so the
  // detail page now holds ~60 stops and the walk needs more than the 30s default.
  test.setTimeout(120_000);
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  await expectNoHoverOnlyLayers(page, 'channel detail');
  await expect(page.getByTestId(TID.entityStatusBadge)).toBeVisible();
});

test('[REQ-channel-027.S3][UIC-C6] hover feedback changes only colour', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await page.goto('/channels');
  await expect(channelCard(page, channel.name)).toBeVisible();
  await expectHoverColourOnly(page, 'channels overview');
});

test('[REQ-channel-027.S2][UIC-A6][UIC-B2] expanded modal content has no inner scrollbars', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedStressProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  await expectNoInnerScrollbars(page, 'stress detail');
  const modal = await openEditChannelModal(page);
  await expectNoInnerScrollbars(page, 'stress editor at rest');
  const row = modal.getByTestId(TID.attributeRow).first();
  await row.getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }).focus();
  await expect(row).toHaveAttribute('data-expanded', 'true');
  await expectNoInnerScrollbars(page, 'stress editor editing');
});

test('[REQ-channel-034.S5][UIC-H2] attribute row content is centred at rest', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.setViewportSize({ width: 1440, height: 900 });
  const { channel } = await seedStressProfile(channelsApi);
  await channelsApi.setFieldValues(channel.id, { 'target-audience': 'Short' }, 'channel');
  await openChannelDetail(page, channel.id, channel.name);
  const modal = await openEditChannelModal(page);
  await expectRowCellsCentred(page, 'channel fields stress');
  await expect(page.getByTestId(TID.attributeRow).first()).toBeVisible();
  const shortRow = modal.getByTestId(TID.attributeRow).first();
  for (const input of await shortRow.getByRole('textbox').all()) {
    const dimensions = await input.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  }
  for (const cell of await shortRow.getByRole('cell').all()) {
    const effects = await cell.evaluate((el) => {
      const descendants = [el, ...el.querySelectorAll('*')];
      return descendants.map((node) => ({
        mask: getComputedStyle(node).maskImage,
        background: getComputedStyle(node).backgroundImage,
      }));
    });
    expect(
      effects.every((effect) => effect.mask === 'none' && !effect.background.includes('gradient')),
      '[attribute:no-fade] no mask or gradient on short cells',
    ).toBe(true);
  }
  const name = UI.attributeNameInput;
  const grip = UI.attributeDragHandle(STRESS_LONG_UNBROKEN_FIELD_LABEL);
  const row = modal
    .getByTestId(TID.attributeRow)
    .filter({ has: page.getByRole(grip.role, { name: grip.name }) });
  const longInput = row.getByRole(name.role, { name: name.name });
  await expectPaintedEllipsis(longInput, `Name cell of "${STRESS_LONG_UNBROKEN_FIELD_LABEL}"`);
  const overflow = await longInput.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(overflow.scrollWidth, '[attribute:overflow] long text exceeds its cell').toBeGreaterThan(
    overflow.clientWidth,
  );
  await expect(longInput).toHaveValue(STRESS_LONG_UNBROKEN_FIELD_LABEL);
  await expect(row.getByRole('menuitem')).toHaveCount(0);
  await expect(
    row.getByRole('button', { name: /actions for|move up|move down|expand/i }),
  ).toHaveCount(0);
  await longInput.focus();
  await expect(row).toHaveAttribute('data-expanded', 'true');
  const tops = await row
    .getByRole('cell')
    .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().top));
  expect(
    Math.max(...tops) - Math.min(...tops),
    '[attribute:edit-top] edit cell tops align',
  ).toBeLessThanOrEqual(1);
  await modal
    .getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name })
    .focus();
  await expect(row).toHaveAttribute('data-expanded', 'false');
});

test('[REQ-channel-034.S5][UIC-B2][UIC-B3] every resting attribute cell (Name, Description, Value) stays on one line with ellipsis only on overflow and no fade in channel and series/episode modes', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await page.setViewportSize({ width: 1440, height: 900 });

  const longDescription =
    'A deliberately long description that runs past the visible width of the cell so it must end in an ellipsis rather than fade';
  const longValue = STRESS_URL_VALUE;
  const created = await channelsApi.create({
    name: 'Cell Check Channel',
    niche: 'finance',
    language: 'English',
    description: 'Cells at rest.',
  });
  const saved = await channelsApi.setFieldDefinitions(created.id, 'channel', [
    {
      label: 'Long description field',
      kind: 'text',
      filledBy: 'owner',
      instruction: longDescription,
      givenTo: [],
    },
    {
      label: 'Long value field',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Short description.',
      givenTo: [],
    },
  ]);
  const values: Record<string, string> = {};
  for (const def of saved.fieldDefinitions) {
    if (def.level === 'channel' && !def.removed) values[def.key] = longValue;
  }
  await channelsApi.setFieldValues(created.id, values, 'channel');
  await channelsApi.setFieldDefinitions(created.id, 'series', [
    {
      label: 'Series long description field',
      kind: 'text',
      filledBy: 'owner',
      instruction: longDescription,
      givenTo: [],
    },
    {
      label: 'Series long value field',
      kind: 'text',
      filledBy: 'ai',
      instruction: longDescription,
      givenTo: [],
    },
  ]);

  await openChannelDetail(page, created.id, created.name);

  type RestingCell = {
    field: string;
    painted: boolean;
    tag: string;
    textOverflow: string;
    overflowX: string;
    whiteSpace: string;
    paintedText: string;
    expectedText: string;
    scrollWidth: number;
    clientWidth: number;
    faded: boolean;
  };

  /**
   * Every resting text cell of a row, read from the element that paints it (`TID.attributeCellText`)
   * rather than from the textarea underneath, whose `text-overflow` Chrome 120 never paints.
   */
  const restingCells = async (rowLabel: string): Promise<RestingCell[]> => {
    const handle = UI.attributeDragHandle(rowLabel);
    const row = page
      .getByTestId(TID.attributeRow)
      .filter({ has: page.getByRole(handle.role, { name: handle.name }) });
    return row.evaluate((el, cellTextId) => {
      const cells: RestingCell[] = [];
      for (const cell of [...el.querySelectorAll('[role="cell"]')]) {
        const control = [
          ...cell.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label]'),
        ].find((element) => element.getBoundingClientRect().height > 0);
        if (!control) continue;
        const field = control.getAttribute('aria-label') ?? '';
        const line = cell.querySelector<HTMLElement>(`[data-testid="${cellTextId}"]`);
        if (!line) {
          cells.push({
            field,
            painted: false,
            tag: '',
            textOverflow: '',
            overflowX: '',
            whiteSpace: '',
            paintedText: '',
            expectedText: '',
            scrollWidth: 0,
            clientWidth: 0,
            faded: false,
          });
          continue;
        }
        const style = getComputedStyle(line);
        let faded = false;
        for (
          let node: Element | null = line;
          node && el.contains(node);
          node = node.parentElement
        ) {
          const base = getComputedStyle(node);
          const before = getComputedStyle(node, '::before');
          const after = getComputedStyle(node, '::after');
          if (
            base.maskImage !== 'none' ||
            before.maskImage !== 'none' ||
            after.maskImage !== 'none' ||
            before.backgroundImage.includes('gradient') ||
            after.backgroundImage.includes('gradient')
          ) {
            faded = true;
          }
        }
        cells.push({
          field,
          painted: true,
          tag: line.tagName.toLowerCase(),
          textOverflow: style.textOverflow,
          overflowX: style.overflowX,
          whiteSpace: style.whiteSpace,
          paintedText: (line.textContent ?? '').trim(),
          expectedText: (control.value || control.placeholder).trim(),
          scrollWidth: line.scrollWidth,
          clientWidth: line.clientWidth,
          faded,
        });
      }
      return cells;
    }, TID.attributeCellText);
  };

  /** The painted line is a real ellipsis-capable element showing the cell's own text. */
  const expectRestingLine = (cells: Awaited<ReturnType<typeof restingCells>>, where: string) => {
    for (const cell of cells) {
      expect(
        cell.painted,
        `[attribute:ellipsis] ${where} "${cell.field}" has no painted line`,
      ).toBe(true);
      if (!cell.painted) continue;
      expect(
        ['textarea', 'input', 'select'],
        `[attribute:ellipsis] ${where} "${cell.field}" paints on <${cell.tag}>, where text-overflow is not standard`,
      ).not.toContain(cell.tag);
      expect(
        cell.textOverflow,
        `[attribute:ellipsis] ${where} "${cell.field}" paints an ellipsis`,
      ).toBe('ellipsis');
      expect(
        cell.overflowX,
        `[attribute:ellipsis] ${where} "${cell.field}" clips its overflow`,
      ).toBe('hidden');
      expect(
        cell.whiteSpace,
        `[attribute:ellipsis] ${where} "${cell.field}" stays on one line`,
      ).toBe('nowrap');
      expect(
        cell.paintedText,
        `[attribute:ellipsis] ${where} "${cell.field}" paints its own value`,
      ).toBe(cell.expectedText);
    }
  };

  // Channel mode: Description and Value are the owner's original bug cells (Name was fine).
  const channelModal = await openEditChannelModal(page);
  await expect(channelModal).toBeVisible();
  await drawerEntered(channelModal);
  await expectAttributeLabelsReadable(page, 'channel attribute cells at rest');
  const descriptionCell = channelModal.getByRole(
    UI.attributeDescriptionInput('Long description field').role,
    { name: UI.attributeDescriptionInput('Long description field').name },
  );
  const valueCell = channelModal.getByRole(UI.attributeValueInput('Long value field').role, {
    name: UI.attributeValueInput('Long value field').name,
  });
  for (const [cellName, cell] of [
    ['Description', descriptionCell],
    ['Value', valueCell],
  ] as const) {
    await expect(cell, `[attribute:overflow] ${cellName} must not be masked`).not.toHaveCSS(
      'mask-image',
      /gradient/,
    );
    // The painted line — not a computed `text-overflow` on the textarea, which Chrome 120 never
    // paints — must show a real ellipsis and really overflow (round 7 F4).
    const painted = await expectPaintedEllipsis(cell, `${cellName} cell`);
    expect(
      painted.scrollWidth,
      `[attribute:overflow] ${cellName} painted line exceeds its resting cell`,
    ).toBeGreaterThan(painted.clientWidth);
  }
  const channelCells = await restingCells('Long description field');
  expect(channelCells.length).toBeGreaterThanOrEqual(2);
  expectRestingLine(channelCells, 'channel');
  expect(
    channelCells.every((cell) => !cell.faded),
    '[attribute:no-fade] no mask or gradient on any channel-mode cell',
  ).toBe(true);

  // Focusing a row expands it: the complete value is reachable without clipping.
  await descriptionCell.focus();
  const longDescGrip = UI.attributeDragHandle('Long description field');
  const expandedRow = page
    .getByTestId(TID.attributeRow)
    .filter({ has: page.getByRole(longDescGrip.role, { name: longDescGrip.name }) });
  await expect(expandedRow).toHaveAttribute('data-expanded', 'true');
  await expectAttributeLabelsReadable(page, 'channel attribute cells expanded');
  await page.keyboard.press('Escape');
  await expect(channelModal).toHaveCount(0);

  // Series/episode mode: the same two text cells sit beside the selects and obey the same rule.
  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  const fieldsModal = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
  await expect(fieldsModal).toBeVisible();
  await drawerEntered(fieldsModal);
  await expectAttributeLabelsReadable(page, 'series/episode attribute cells at rest');
  const seriesCells = await restingCells('Series long description field');
  expect(seriesCells.length).toBeGreaterThanOrEqual(2);
  expectRestingLine(seriesCells, 'series/episode');
  expect(
    seriesCells.every((cell) => !cell.faded),
    '[attribute:no-fade] no mask or gradient on any series/episode cell',
  ).toBe(true);
  const seriesDescription = fieldsModal.getByRole(
    UI.attributeDescriptionInput('Series long description field').role,
    { name: UI.attributeDescriptionInput('Series long description field').name },
  );
  await seriesDescription.focus();
  await expectAttributeLabelsReadable(page, 'series/episode attribute cells expanded');
  await page.keyboard.press('Escape');
  await expect(fieldsModal).toHaveCount(0);
});

test('[REQ-channel-035.S3][UIC-D6] channel detail omits unrequested counts', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  await expectNoCounts(page, 'channel detail');
  // D13: no gate band copy; `D18` gives the step's one review switch its own `Pauses for your
  // review` label, and that is the only gate copy the page shows.
  await expect(stepPauseToggle(page, 'Script')).toBeVisible();
  await expect(stepRow(page, 'script').getByTestId(TID.stepGateRow)).toHaveAttribute(
    'data-gate',
    'pause',
  );
  await expect(stepRow(page, 'script')).not.toContainText(/Continues to .* automatically/);
});

test('[REQ-channel-027.S5] long field lists use short disclosure labels', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  const fields = seriesEpisodeCard(page);
  const showMore = fields.getByRole(UI.showMoreButton.role, {
    name: UI.showMoreButton.name,
    exact: true,
  });
  await expect(showMore).toBeVisible();
  await showMore.click();
  await expect(
    fields.getByRole(UI.showLessButton.role, { name: UI.showLessButton.name, exact: true }),
  ).toBeVisible();
});

test('[REQ-channel-028.S2] setup refusal opens only through its info trigger', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { setupChannel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, setupChannel.id, setupChannel.name);
  const info = page.getByRole(UI.statusRefusalInfoButton.role, {
    name: UI.statusRefusalInfoButton.name,
  });
  await expect(info).toBeVisible();
  await info.click();
  await expect(page.getByTestId(TID.statusRefusalPopover)).toContainText('No outputs');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`[REQ-channel-036.S1][UIC-H3] filled-by choices use named icons without visible actor text (${scheme})`, async ({
    page,
    channelsApi,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await channelsApi.removeAll();
    const { channel } = await seedNominalProfile(channelsApi);
    await openChannelDetail(page, channel.id, channel.name);
    await page
      .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      })
      .click();
    const modal = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    const filledBy = UI.attributeFilledBySelect('Core thesis');
    const fieldRow = modal
      .getByTestId(TID.attributeRow)
      .filter({ has: page.getByRole(filledBy.role, { name: filledBy.name }) });
    const icon = fieldRow.getByTestId(TID.actorUserIcon);
    const iconColour = await icon.evaluate((el) => getComputedStyle(el).color);
    const textColour = await modal.evaluate((el) => getComputedStyle(el).color);
    expect(iconColour, '[attribute:actor-colour] selected actor icon uses normal text colour').toBe(
      textColour,
    );
    await modal.getByRole(filledBy.role, { name: filledBy.name }).focus();
    if (!(await page.getByRole('listbox').isVisible())) {
      await modal.getByRole(filledBy.role, { name: filledBy.name }).click();
    }
    const you = page.getByRole('option', { name: 'You', exact: true });
    const agent = page.getByRole('option', { name: 'Agent', exact: true });
    await expect(you).not.toHaveText(/You/);
    await expect(agent).not.toHaveText(/Agent/);
    await expect(you.getByTestId(TID.actorUserIcon)).toBeVisible();
    await expect(agent.getByTestId(TID.actorRobotIcon)).toBeVisible();
  });
}

test('[REQ-channel-026.S9] channel identity is in the shell and sidebar lists pages only', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  const header = page
    .getByRole(UI.appHeader.role)
    .filter({ has: page.getByRole(UI.navBrandLink.role, { name: UI.navBrandLink.name }) });
  await expect(
    header.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name }),
  ).toHaveValue(channel.name);
  await expect(header.getByRole('heading', { level: 1 })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: channel.name, level: 1 })).toHaveCount(1);
  await expect(header.getByText('All-in-One Studio')).toHaveCount(0);
  const navbar = page.getByTestId(TID.appNavbar);
  await expect(navbar.getByRole('link', { name: channel.name })).toHaveCount(0);
  await expect(
    navbar.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }),
  ).toBeVisible();
  await expect(navbar.getByRole(UI.navJobsLink.role, { name: UI.navJobsLink.name })).toBeVisible();
  await expect(page).toHaveTitle(`${channel.name} — All-in-One Studio`);
});

test('[REQ-channel-035.S1][UIC-H4] production plan information has one drawer and no inline legend', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  const plan = card(page, UI.outputPlanSectionHeading.name);
  await expect(plan.getByText(/who signs off on the output/i)).toHaveCount(0);
  await plan
    .getByRole(UI.productionPlanInfoButton.role, { name: UI.productionPlanInfoButton.name })
    .click();
  const drawer = page.getByRole(planGuideDrawer.role, {
    name: planGuideDrawer.name,
  });
  await expect(drawer).toBeVisible();
  await drawerEntered(drawer);
  // `D18`: five numbered guide sections, each explaining one part of the plan.
  await expect(drawer.getByRole('heading', { level: 4 })).toHaveCount(5);
  await expect(drawer.getByText('Pause between steps', { exact: true })).toBeVisible();
  await expect(drawer.getByText(/output fails its checks/i)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await outputItem(page, 'Series plan').getByTestId(TID.actorChip).click();
  await expect(page.getByTestId(TID.infoTipPopover)).toHaveCount(0);
});
