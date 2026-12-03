import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import { channelCard, openChannelDetail, outputItem, stepRow } from './support/app.js';
import {
  PAIRWISE_CONTEXTS,
  formatContext,
  openContextPage,
  type ContextSpec,
} from './support/contexts.js';
import { expect, test } from './support/fixtures.js';
import {
  PRODUCING_ACTIVITY,
  WAITING_ACTIVITY,
  seedNominalProfile,
  withActivityOverlay,
} from './support/profiles.js';
import { e2eSlot } from './support/stack.js';

function toastContaining(page: Page, text: string): Locator {
  return page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem).filter({ hasText: text });
}

/**
 * Automated UI checklist verification suite (`docs/ui-checklist.md` & `specs/changes/channel/test-list.md`):
 *   - `[UIC-C6]` hover & pressed (`:active`) feedback in `@media (hover: hover)`
 *   - `[UIC-D1]` named empty state + single creation action
 *   - `[UIC-D3]` specific error copy on alerts and error toasts (no `"Something went wrong"`)
 *   - `[UIC-E4]` status badges always carry visible text alongside colour
 *   - `[UIC-F5]` colour-scheme toggle instant + reload persistence with zero wrong-scheme flash
 *   - `[UIC-F6]` OS dark/light preference respected with no saved choice
 *   - `[UIC-E3]` WCAG 2.5.3 label-in-name on the step review toggle (`Toggle <step> review: <Owner|Auto>`)
 */

function findContext(id: string): ContextSpec {
  const found = PAIRWISE_CONTEXTS.find((ctx) => ctx.id === id);
  if (!found) throw new Error(`Unknown context id: ${id}`);
  return found;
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

interface InteractionStyleSnapshot {
  cursor: string;
  backgroundColor: string;
  borderColor: string;
  boxShadow: string;
  transform: string;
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

    // 5. ActorChip, InfoTip, and IconAction (More channel actions)
    await expectPointerFeedback(
      session.page,
      outputItem(session.page, 'Series plan').getByTestId(TID.actorChip),
      'ActorChip (output approver)',
    );
    await expectPointerFeedback(
      session.page,
      session.page.getByRole(UI.moreChannelActionsButton.role, {
        name: UI.moreChannelActionsButton.name,
      }),
      'IconAction (More channel actions)',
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

test('[UIC-D1] empty states name what is missing and offer the single creation action rather than a blank box', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();

  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await session.page.goto('/channels');

    const emptyBox = session.page.getByTestId(TID.channelsEmptyState);
    await expect(emptyBox).toBeVisible();
    await expect(session.page.getByTestId(TID.channelCard)).toHaveCount(0);

    const box = await emptyBox.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(30);

    // Names what is missing with zero explainer copy (RULE-no-explainer, D1, D4).
    await expect(emptyBox).toContainText('No channels yet');
    await expect(
      session.page.getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name }),
    ).toHaveCount(0);

    // Single creation action opens New channel Modal.
    const emptyNewBtn = emptyBox.getByRole(UI.newChannelButton.role, {
      name: UI.newChannelButton.name,
    });
    await expect(emptyNewBtn).toBeVisible();
    await emptyNewBtn.click();

    const modal = session.page.getByRole(UI.newChannelModal.role, {
      name: UI.newChannelModal.name,
    });
    await expect(modal).toBeVisible();
    const createBtn = modal.getByRole(UI.createChannelButton.role, {
      name: UI.createChannelButton.name,
    });
    await expect(createBtn).toBeVisible();
    await expect(createBtn).toBeDisabled();

    await modal
      .getByRole(UI.channelNameInput.role, { name: UI.channelNameInput.name })
      .fill('First Custom Channel');
    await modal
      .getByRole(UI.nicheOptionButton('Custom').role, {
        name: UI.nicheOptionButton('Custom').name,
      })
      .click();
    await expect(createBtn).toBeEnabled();
    await createBtn.click();

    await expect(
      toastContaining(
        session.page,
        'First Custom Channel created. Add outputs to finish setup.',
      ).last(),
    ).toBeVisible();

    // Detail page of an empty custom channel names missing outputs and offers Add output.
    const topicStep = session.page.getByTestId(TID.stepTimelineItem('topic'));
    await expect(topicStep).toContainText('No outputs in this step');
    await expect(
      session.page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }),
    ).toBeEnabled();

    // Returning to /channels removes the empty state and shows the created channel card.
    await session.page
      .getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name })
      .click();
    await expect(channelCard(session.page, 'First Custom Channel')).toBeVisible();
    await expect(emptyBox).toHaveCount(0);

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
    await session.page.route(`**/channels/${nominal.channel.id}/review-map/**`, failWrite);
    try {
      await stepRow(session.page, 'script').getByText('Keep going', { exact: true }).click();

      const errorToast = session.page
        .getByRole(UI.toastRegion.role)
        .getByTestId(TID.toastItem)
        .last();
      await expect(errorToast).toBeVisible();
      await expect(errorToast).toHaveAttribute('data-status', 'error');

      const toastText = (await errorToast.innerText()).trim();
      expect(toastText).toContain('Review update failed');
      expect(toastText).toContain(writeReason);
      expect(toastText).not.toMatch(/something went wrong/i);

      await session.page.waitForTimeout(500);
      await expect(errorToast).toBeVisible();

      await errorToast
        .getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name })
        .click();
      await expect(errorToast).toHaveCount(0);
    } finally {
      await session.page.unroute(`**/channels/${nominal.channel.id}/review-map/**`, failWrite);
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

test('[UIC-E3] [REQ-channel-014.S2] step review toggle accessible name includes its visible Owner/Auto label (WCAG 2.5.3)', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    const scriptStep = stepRow(session.page, 'script');
    const pauseRadio = scriptStep.getByRole(UI.stepGateRadio('Pause for me').role, {
      name: UI.stepGateRadio('Pause for me').name,
    });
    const keepGoingRadio = scriptStep.getByRole(UI.stepGateRadio('Keep going').role, {
      name: UI.stepGateRadio('Keep going').name,
    });

    await expect(pauseRadio).toBeChecked();
    await expect(pauseRadio).toHaveAccessibleName(/Pause for me/);
    await expect(keepGoingRadio).toHaveAccessibleName(/Keep going/);

    await scriptStep.getByText('Keep going', { exact: true }).click();
    await expect(
      toastContaining(session.page, 'Episodes no longer wait after Script').last(),
    ).toBeVisible();
    await expect(keepGoingRadio).toBeChecked();

    // Salvage sentence SegmentedControl radios also expose label-in-name.
    const aiRadio = session.page.getByRole(UI.salvageOptionRadio('AI repairs it').role, {
      name: UI.salvageOptionRadio('AI repairs it').name,
    });
    const manualRadio = session.page.getByRole(UI.salvageOptionRadio('I fix it').role, {
      name: UI.salvageOptionRadio('I fix it').name,
    });
    await expect(aiRadio).toHaveAccessibleName(/AI repairs it/);
    await expect(manualRadio).toHaveAccessibleName(/I fix it/);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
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
    await expect(session.page.getByText(/If an output fails its checks/i)).toBeVisible();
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
