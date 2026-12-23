import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { drawerEntered } from './support/app.js';
import {
  VIEWPORTS,
  formatContext,
  isBelowSm,
  openContextPage,
  type ContextSpec,
} from './support/contexts.js';
import {
  expectAlignment,
  expectAnchorsResolve,
  expectAxeClean,
  expectDocumentTitleAndNo404s,
  expectFocusNotObscured,
  expectHoverColourOnly,
  expectLayersInViewport,
  expectMinFontSize,
  expectModalFooterVisible,
  expectNoClippedText,
  expectNoCounts,
  expectNoHoverOnlyLayers,
  expectNoInnerScrollbars,
  expectToastsTopLeft,
  expectReflow,
  expectRowRhythm,
  expectRowRhythmIn,
  expectSentenceCase,
  expectToastsClearOfDialog,
  expectTokenForms,
  expectTouchTargets44,
} from './support/oracles.js';
import { resetPlaybook } from './support/playbook.js';
import {
  PLAYBOOK_CONTEXT_MATRIX,
  PLAYBOOK_TABLET800_CONTEXTS,
  STRESS_MOVE_NAME,
  seedPlaybookNominalProfile,
  seedPlaybookStressProfile,
} from './support/playbook-profiles.js';
import { e2eSlot } from './support/stack.js';

/**
 * Playbook UI quality oracle & pairwise context suite (`specs/changes/playbook/test-list.md`
 * TL-P018, `REQ-playbook-ui-003.S5`, `004.S2`, `005.S4`, `007.S4`, `007.S5`, `008.S1`–`S3`,
 * `009.S1`–`S3`, `010.S1`–`S4`).
 *
 * Every locator uses registered `UI` (ARIA role + accessible name) or `TID` (`data-testid`)
 * identities from `apps/web/src/shared/ui/lib/test-ids.ts` — never CSS classes or raw tags.
 */

function byUi(root: Page | Locator, id: { role: string; name: string }, exact = false): Locator {
  return root.getByRole(id.role as Parameters<Page['getByRole']>[0], {
    name: id.name,
    ...(exact ? { exact: true } : {}),
  });
}

async function openPlaybookList(page: Page): Promise<void> {
  await page.goto('/playbook');
  await expect(byUi(page, UI.playbookHeading, true)).toBeVisible();
}

async function openPlaybookMove(page: Page, moveId: string, moveName: string): Promise<void> {
  await page.goto(`/playbook/${moveId}`);
  await expect(byUi(page, UI.moveDetailHeading(moveName))).toBeVisible();
}

async function selectMantineOption(
  page: Page,
  combobox: Locator,
  optionName: string | RegExp,
): Promise<void> {
  await expect(combobox).toBeVisible();
  await combobox.click();
  await page.getByRole('option', { name: optionName }).first().click();
}

async function assertCoreLayoutOracles(page: Page, label: string): Promise<void> {
  await expectReflow(page, label);
  await expectNoClippedText(page, label);
  await expectNoInnerScrollbars(page, label);
  await expectTouchTargets44(page, label);
  await expectLayersInViewport(page, label);
}

/**
 * Runs a batch of pairwise contexts (`CTX-01`..`CTX-48`) against `/playbook` and
 * `/playbook/$moveId`, checking layout, reflow, touch targets, row rhythm, anchors, and console
 * cleanliness in every context, plus `expectAxeClean` on covering viewport × scheme pairs.
 */
async function runContextBatch(
  browser: Parameters<typeof openContextPage>[0],
  contexts: readonly ContextSpec[],
  targetMoveId: string,
  targetMoveName: string,
): Promise<void> {
  const axeCovered = new Set<string>();

  for (const spec of contexts) {
    const opened = await openContextPage(browser, spec);
    try {
      const ctxLabel = formatContext(spec);

      // 1. `/playbook` library state
      await openPlaybookList(opened.page);
      const cards = opened.page.getByTestId(TID.playbookMoveCard);
      await expect(cards.first(), `${ctxLabel}: expected Playbook move cards`).toBeVisible();
      await assertCoreLayoutOracles(opened.page, `${ctxLabel} :: /playbook`);
      if ((await cards.count()) >= 2) {
        await expectRowRhythmIn(
          [
            {
              name: `${ctxLabel} :: move library card titles`,
              rows: cards.getByTestId(TID.playbookCardTitleRow),
            },
            {
              name: `${ctxLabel} :: move library card keys`,
              rows: cards.getByTestId(TID.playbookCardKeyRow),
            },
            {
              name: `${ctxLabel} :: move library categories`,
              rows: cards.getByTestId(TID.categoryText),
            },
          ],
          { gaps: false },
        );
      }

      const axeKey = `${spec.viewport.width}-${spec.colorScheme}-${spec.profile}`;
      if (!axeCovered.has(axeKey)) {
        await expectAxeClean(opened.page, `${ctxLabel} :: /playbook`);
      }

      // 2. `/playbook/$moveId` detail state
      await openPlaybookMove(opened.page, targetMoveId, targetMoveName);
      await assertCoreLayoutOracles(opened.page, `${ctxLabel} :: /playbook/$moveId`);
      await expectAnchorsResolve(opened.page, `${ctxLabel} :: /playbook/$moveId`);

      const slotRows = opened.page.getByTestId(TID.moveSlotRow);
      if ((await slotRows.count()) >= 2) {
        await expectRowRhythm(slotRows, { label: `${ctxLabel} :: specification slots` });
      }
      const beatRows = opened.page.getByTestId(TID.moveBeatRow);
      if ((await beatRows.count()) >= 2) {
        await expectRowRhythm(beatRows, { label: `${ctxLabel} :: specification beats` });
      }
      const useRows = opened.page.getByTestId(TID.moveUseRow);
      if ((await useRows.count()) >= 2) {
        await expectRowRhythm(useRows, { label: `${ctxLabel} :: move uses` });
      }

      if (!axeCovered.has(axeKey)) {
        await expectAxeClean(opened.page, `${ctxLabel} :: /playbook/$moveId`);
        axeCovered.add(axeKey);
      }

      expect(opened.errors, `${ctxLabel}: unexpected console/page errors`).toEqual([]);
    } finally {
      await opened.close();
    }
  }
}

test.describe('Playbook UI quality oracles', () => {
  test('[REQ-playbook-ui-008.S2] [REQ-playbook-ui-010.S1] [UIC-B4] [UIC-B7] [UIC-E3] [UIC-E4] [UIC-F3] [UIC-H7] pairwise nominal contexts (CTX-01..CTX-47 odd) pass all layout, rhythm, and axe oracles', async ({
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const seed = await seedPlaybookNominalProfile(request);
    const nominalContexts = PLAYBOOK_CONTEXT_MATRIX.filter((c) => c.profile === 'nominal');
    expect(nominalContexts).toHaveLength(24);
    await runContextBatch(browser, nominalContexts, seed.numberLands.id, seed.numberLands.name);
  });

  test('[REQ-playbook-ui-008.S2] [REQ-playbook-ui-010.S1] [UIC-B4] [UIC-B7] [UIC-F3] [UIC-H7] pairwise stress contexts (CTX-02..CTX-48 even) pass all layout, rhythm, and axe oracles', async ({
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const seed = await seedPlaybookStressProfile(request);
    const stressContexts = PLAYBOOK_CONTEXT_MATRIX.filter((c) => c.profile === 'stress');
    expect(stressContexts).toHaveLength(24);
    await runContextBatch(browser, stressContexts, seed.primaryMove.id, STRESS_MOVE_NAME);
  });

  test('[REQ-playbook-ui-003.S5] [REQ-playbook-ui-005.S4] [UIC-B4] [UIC-H2] profile header and Remotion preview fit 320px, 768px, 800px tablet, and 1440px under stress data in light and dark', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedPlaybookStressProfile(request);
    const specs: ContextSpec[] = [
      {
        id: 'STRESS-320-L',
        viewport: VIEWPORTS.mobile320,
        colorScheme: 'light',
        input: 'mouse',
        profile: 'stress',
      },
      {
        id: 'STRESS-375-D',
        viewport: VIEWPORTS.mobile375,
        colorScheme: 'dark',
        input: 'touch',
        profile: 'stress',
      },
      {
        id: 'STRESS-768-L',
        viewport: VIEWPORTS.tablet768,
        colorScheme: 'light',
        input: 'mouse',
        profile: 'stress',
      },
      ...PLAYBOOK_TABLET800_CONTEXTS,
      {
        id: 'STRESS-1440-D',
        viewport: VIEWPORTS.desktop1440,
        colorScheme: 'dark',
        input: 'mouse',
        profile: 'stress',
      },
    ];

    for (const spec of specs) {
      const opened = await openContextPage(browser, spec);
      try {
        const label = formatContext(spec);
        await openPlaybookMove(opened.page, seed.primaryMove.id, STRESS_MOVE_NAME);
        await expectReflow(opened.page, label);
        await expectNoClippedText(opened.page, label);
        await expectAlignment(opened.page, label);

        const preview = byUi(opened.page, UI.movePreviewSection);
        await expect(preview, `${label}: Move preview region must be visible`).toBeVisible();
        const box = await preview.boundingBox();
        expect(box, `${label}: Move preview has no bounding box`).not.toBeNull();
        expect(
          box!.x + box!.width,
          `${label}: Move preview overflows viewport width (${spec.viewport.width}px)`,
        ).toBeLessThanOrEqual(spec.viewport.width + 1);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-playbook-ui-004.S2] [UIC-E1] [UIC-G2] waiting and failure anchors scroll #move-checklist clear of the sticky header and idle omits activity zone', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const seed = await seedPlaybookStressProfile(request);
    const opened = await openContextPage(browser, {
      id: 'ANCHOR-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'mouse',
      profile: 'stress',
    });

    try {
      await openPlaybookMove(opened.page, seed.primaryMove.id, STRESS_MOVE_NAME);

      // v1 (approved) must omit Build activity completely (`G2`).
      await expect(
        byUi(opened.page, UI.moveActivitySection),
        'approved version must not render Build activity',
      ).toHaveCount(0);

      // Switch to v4 (proposed + ready waiting): Review checklist anchor must resolve clear of header.
      await selectMantineOption(opened.page, byUi(opened.page, UI.moveVersionSelect), /v4\b/);
      const activity = byUi(opened.page, UI.moveActivitySection);
      await expect(activity).toBeVisible();
      await expectAnchorsResolve(opened.page, 'v4 waiting :: #move-checklist');

      await byUi(activity, UI.reviewChecklistLink).click();
      await expect(opened.page).toHaveURL(/#move-checklist$/);
      const headerBottom = await byUi(opened.page, UI.appHeader).evaluate(
        (el) => el.getBoundingClientRect().bottom,
      );
      const checklistTop = await byUi(opened.page, UI.moveChecklistSection).evaluate(
        (el) => el.getBoundingClientRect().top,
      );
      expect(
        checklistTop,
        `#move-checklist top (${checklistTop}px) must sit below sticky header bottom (${headerBottom}px)`,
      ).toBeGreaterThanOrEqual(headerBottom - 1);

      // Switch to v3 (checklist-exhausted failed): View failed checks anchor must also resolve clear.
      await selectMantineOption(opened.page, byUi(opened.page, UI.moveVersionSelect), /v3\b/);
      await expect(byUi(activity, UI.viewFailedChecksLink)).toBeVisible();
      await expectAnchorsResolve(opened.page, 'v3 failed :: #move-checklist');
    } finally {
      await opened.close();
    }
  });

  test('[REQ-playbook-ui-007.S4] [REQ-playbook-ui-010.S4] [UIC-A6] [UIC-B2] [UIC-G5] Playbook drawers render as bottom sheets on mobile with pinned footer and body-only scroll across viewports', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedPlaybookNominalProfile(request);
    const viewports = [VIEWPORTS.mobile320, VIEWPORTS.mobile375, VIEWPORTS.desktop1440] as const;

    for (const viewport of viewports) {
      const mobile = isBelowSm(viewport);
      const opened = await openContextPage(browser, {
        id: `MODAL-${viewport.width}`,
        viewport,
        colorScheme: 'light',
        input: mobile ? 'touch' : 'mouse',
        profile: 'nominal',
      });
      try {
        const label = `${viewport.width}px`;

        // 1. Test scene need modal on `/playbook` (no inline form in page flow)
        await openPlaybookList(opened.page);
        await expect(byUi(opened.page, UI.sceneNeedIntentInput)).toHaveCount(0);
        const openSceneNeed = byUi(opened.page, UI.testSceneNeedButton).first();
        await expect(openSceneNeed).toBeVisible();
        await openSceneNeed.click();
        const sceneModal = byUi(opened.page, UI.sceneNeedModal);
        await expect(sceneModal).toBeVisible();
        await drawerEntered(sceneModal);
        if (mobile) {
          const bounds = await sceneModal.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.x).toBeCloseTo(0, 0);
          expect(bounds!.width).toBeCloseTo(viewport.width, 0);
          expect(bounds!.y).toBeGreaterThan(0);
          expect(bounds!.y + bounds!.height).toBeCloseTo(viewport.height, 0);
        }
        await expectModalFooterVisible(opened.page, `${label} :: Test scene need`);
        await expectNoInnerScrollbars(opened.page, `${label} :: Test scene need`);
        await expectReflow(opened.page, `${label} :: Test scene need`);
        await expectToastsClearOfDialog(opened.page, `${label} :: Test scene need`);
        await opened.page.keyboard.press('Escape');
        await expect(sceneModal).toHaveCount(0);

        // 2. Revise move & Add move use modals on `/playbook/$moveId` (no inline forms)
        await openPlaybookMove(opened.page, seed.numberLands.id, seed.numberLands.name);
        await expect(byUi(opened.page, UI.reviseNotesInput)).toHaveCount(0);
        await expect(byUi(opened.page, UI.moveUseCutRefInput)).toHaveCount(0);

        await byUi(opened.page, UI.reviseMoveButton).click();
        const reviseModal = byUi(opened.page, UI.reviseMoveModal);
        await expect(reviseModal).toBeVisible();
        await drawerEntered(reviseModal);
        if (mobile) {
          const bounds = await reviseModal.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.x).toBeCloseTo(0, 0);
          expect(bounds!.width).toBeCloseTo(viewport.width, 0);
          expect(bounds!.y).toBeGreaterThan(0);
          expect(bounds!.y + bounds!.height).toBeCloseTo(viewport.height, 0);
        }
        await expectModalFooterVisible(opened.page, `${label} :: Revise move`);
        await expectNoInnerScrollbars(opened.page, `${label} :: Revise move`);
        await expectReflow(opened.page, `${label} :: Revise move`);
        await opened.page.keyboard.press('Escape');
        await expect(reviseModal).toHaveCount(0);

        await byUi(opened.page, UI.addMoveUseButton).click();
        const useModal = byUi(opened.page, UI.addMoveUseModal);
        await expect(useModal).toBeVisible();
        await drawerEntered(useModal);
        if (mobile) {
          const bounds = await useModal.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.x).toBeCloseTo(0, 0);
          expect(bounds!.width).toBeCloseTo(viewport.width, 0);
          expect(bounds!.y).toBeGreaterThan(0);
          expect(bounds!.y + bounds!.height).toBeCloseTo(viewport.height, 0);
        }
        await expectModalFooterVisible(opened.page, `${label} :: Add move use`);
        await expectNoInnerScrollbars(opened.page, `${label} :: Add move use`);
        await expectReflow(opened.page, `${label} :: Add move use`);
        await opened.page.keyboard.press('Escape');
        await expect(useModal).toHaveCount(0);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-playbook-ui-007.S5] [UIC-C4] Playbook page toasts dock top-left on desktop (1440px) and under the header on mobile (375px)', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const seed = await seedPlaybookNominalProfile(request);

    for (const viewport of [VIEWPORTS.desktop1440, VIEWPORTS.mobile375] as const) {
      const opened = await openContextPage(browser, {
        id: `TOAST-${viewport.width}`,
        viewport,
        colorScheme: 'light',
        input: isBelowSm(viewport) ? 'touch' : 'mouse',
        profile: 'nominal',
      });
      try {
        const label = `Playbook page toast @ ${viewport.width}px`;

        // Trigger a real pulled scene-need resolution -> page toast `Move matched`
        await openPlaybookList(opened.page);
        const trigger = byUi(opened.page, UI.testSceneNeedButton).first();
        await expect(trigger).toBeVisible();
        await trigger.click();
        const modal = byUi(opened.page, UI.sceneNeedModal);
        await byUi(modal, UI.sceneNeedIntentInput).fill(
          'Land one defining figure cleanly on screen.',
        );
        await byUi(modal, UI.sceneNeedSubmitButton).click();
        await expect(modal).toHaveCount(0);
        await expect(
          opened.page.getByTestId(TID.toastItem).filter({ hasText: 'Move matched' }),
        ).toBeVisible();
        await expectToastsTopLeft(opened.page, `${label} :: /playbook`);

        // Trigger a real Add move use creation -> page toast `Move use created`
        await openPlaybookMove(opened.page, seed.numberLands.id, seed.numberLands.name);
        await byUi(opened.page, UI.addMoveUseButton).click();
        const useModal = byUi(opened.page, UI.addMoveUseModal);
        await byUi(useModal, UI.moveUseCutRefInput).fill(`cut_toast_${viewport.width}`);
        await byUi(useModal, UI.saveMoveUseButton).click();
        await expect(useModal).toHaveCount(0);
        await expect(
          opened.page.getByTestId(TID.toastItem).filter({ hasText: 'Move use created' }),
        ).toBeVisible();
        await expectToastsTopLeft(opened.page, `${label} :: /playbook/$moveId`);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-playbook-ui-008.S1] [REQ-playbook-ui-008.S2] [UIC-H3] [UIC-H7] token forms, min font size, and row rhythm hold across rest and expanded states in light and dark', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedPlaybookStressProfile(request);

    for (const colorScheme of ['light', 'dark'] as const) {
      const opened = await openContextPage(browser, {
        id: `TOKENS-1440-${colorScheme}`,
        viewport: VIEWPORTS.desktop1440,
        colorScheme,
        input: 'mouse',
        profile: 'stress',
      });
      try {
        const label = `1440 ${colorScheme}`;

        await openPlaybookList(opened.page);
        await expectTokenForms(opened.page, `${label} :: /playbook`);
        await expectMinFontSize(opened.page, `${label} :: /playbook`);

        await openPlaybookMove(opened.page, seed.primaryMove.id, STRESS_MOVE_NAME);
        await expectTokenForms(opened.page, `${label} :: /playbook/$moveId`);
        await expectMinFontSize(opened.page, `${label} :: /playbook/$moveId`);

        // A check is whole at rest with no control (`RULE-checklist`); a move-use row expands on
        // Enter. Neither grows an inner scrollbar.
        const firstCheck = opened.page.getByTestId(TID.moveChecklistRow).first();
        await expect(firstCheck).toBeVisible();
        await expect(firstCheck.getByRole('button')).toHaveCount(0);

        const firstUseToggle = byUi(opened.page, UI.moveUsesSection)
          .getByTestId(TID.moveRowToggle)
          .first();
        await firstUseToggle.focus();
        await opened.page.keyboard.press('Enter');
        await expect(firstUseToggle).toHaveAttribute('aria-expanded', 'true');
        await expectNoInnerScrollbars(opened.page, `${label} :: expanded move-use row`);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-playbook-ui-008.S3] [UIC-F3] [UIC-F5] [UIC-F6] OS dark preference, colour scheme toggle persistence, and prefers-reduced-motion hold on Playbook routes', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const seed = await seedPlaybookNominalProfile(request);

    const darkContext = await browser.newContext({
      baseURL: e2eSlot().webUrl,
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    const page = await darkContext.newPage();
    try {
      await openPlaybookList(page);
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'dark');
      await expectAxeClean(page, 'OS-dark first load :: /playbook');

      // Toggle to light and verify persistence across reload
      await byUi(page, UI.colorSchemeToggle).click();
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'light');
      await page.reload();
      await expect(byUi(page, UI.playbookHeading, true)).toBeVisible();
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'light');
      await expectAxeClean(page, 'toggled light after reload :: /playbook');

      // Detail route respects persisted scheme and passes axe under reduced motion
      await openPlaybookMove(page, seed.numberLands.id, seed.numberLands.name);
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'light');
      await expectAxeClean(page, 'persisted light :: /playbook/$moveId');
    } finally {
      await darkContext.close();
    }
  });

  test('[REQ-playbook-ui-009.S1] [REQ-playbook-ui-009.S2] [REQ-playbook-ui-009.S3] [UIC-C6] [UIC-D1] [UIC-D3] [UIC-E6] [UIC-H4] click-only explanations return focus on Escape, copy is concise, and hover is colour-only', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    await resetPlaybook();

    const opened = await openContextPage(browser, {
      id: 'EXPLAIN-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'mouse',
      profile: 'nominal',
    });
    try {
      // Empty library state (`D1`: named empty state + single creation action, zero counts)
      await openPlaybookList(opened.page);
      await expect(opened.page.getByTestId(TID.playbookEmptyState)).toContainText('No moves yet');
      await expectNoCounts(opened.page, 'empty /playbook');
      await expectSentenceCase(opened.page, 'empty /playbook');

      // Seed nominal moves and verify click-only (i) explanations + hover colour-only
      const seed = await seedPlaybookNominalProfile(request);
      await openPlaybookList(opened.page);
      await expectNoHoverOnlyLayers(opened.page, '/playbook');
      await expectHoverColourOnly(opened.page, '/playbook');
      await expectNoCounts(opened.page, 'populated /playbook');

      await openPlaybookMove(opened.page, seed.numberLands.id, seed.numberLands.name);
      await expectNoHoverOnlyLayers(opened.page, '/playbook/$moveId');
      await expectHoverColourOnly(opened.page, '/playbook/$moveId');
      await expectNoCounts(opened.page, '/playbook/$moveId');
      await expectSentenceCase(opened.page, '/playbook/$moveId', {
        ignoreTexts: [seed.numberLands.name],
      });

      // Activate each detail (i) trigger via keyboard Enter and verify Escape restores focus
      for (const trigger of [UI.movePreviewInfoButton, UI.moveSpecInfoButton]) {
        const button = byUi(opened.page, trigger);
        await expect(button).toBeVisible();
        await button.focus();
        await opened.page.keyboard.press('Enter');
        await expectLayersInViewport(opened.page, `${trigger.name} open`);
        await opened.page.keyboard.press('Escape');
        await expect(button).toBeFocused();
      }
    } finally {
      await opened.close();
    }
  });

  test('[REQ-playbook-ui-010.S1] [REQ-playbook-ui-010.S2] [UIC-B5] [UIC-C3] [UIC-E2] mobile Burger nav, 200% zoom, focus clearance, in-place Reject confirm, and NOT_FOUND recovery hold', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedPlaybookNominalProfile(request);

    // 1. Mobile 320px Burger nav collapses and closes on route selection + focus clearance
    const mobile = await openContextPage(browser, {
      id: 'NAV-320-L',
      viewport: VIEWPORTS.mobile320,
      colorScheme: 'light',
      input: 'touch',
      profile: 'nominal',
    });
    try {
      await mobile.page.goto('/channels');
      await byUi(mobile.page, UI.navToggleBurger).click();
      const playbookNav = byUi(mobile.page, UI.playbookNav);
      await expect(playbookNav).toBeVisible();
      await playbookNav.click();
      await expect(mobile.page).toHaveURL(/\/playbook$/);
      await expect(byUi(mobile.page, UI.playbookHeading, true)).toBeVisible();
      await expect(playbookNav).toBeHidden();
      await expectReflow(mobile.page, '320px after Burger nav');
      await expectTouchTargets44(mobile.page, '320px /playbook');
      await expectFocusNotObscured(mobile.page, '320px /playbook');
    } finally {
      await mobile.close();
    }

    // 2. Desktop: 200% zoom reflow, title/no-404s, in-place Reject confirm (C3), NOT_FOUND recovery
    const desktop = await openContextPage(browser, {
      id: 'A11Y-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'keyboard',
      profile: 'nominal',
    });
    try {
      await openPlaybookMove(desktop.page, seed.mechanismFlow.id, seed.mechanismFlow.name);
      await expectDocumentTitleAndNo404s(desktop.page, '/playbook/$moveId', {
        expectedTitle: /All-in-One Studio/,
      });
      await expectFocusNotObscured(desktop.page, '1440px /playbook/$moveId');

      // In-place Reject confirm (`C3`): no modal opens, Cancel restores Reject
      await selectMantineOption(desktop.page, byUi(desktop.page, UI.moveVersionSelect), /v2\b/);
      await byUi(desktop.page, UI.rejectMoveButton).click();
      await expect(desktop.page.getByRole('dialog')).toHaveCount(0);
      await expect(byUi(desktop.page, UI.confirmRejectButton)).toBeVisible();
      await byUi(desktop.page, UI.cancelRejectButton).click();
      await expect(byUi(desktop.page, UI.rejectMoveButton)).toBeVisible();

      // 200% zoom check (720px effective width at 2x scale)
      await desktop.page.setViewportSize({ width: 720, height: 450 });
      await expectReflow(desktop.page, '200% zoom /playbook/$moveId');
      await expectNoClippedText(desktop.page, '200% zoom /playbook/$moveId');

      // NOT_FOUND state (`REQ-playbook-ui-010.S2`)
      await desktop.page.goto('/playbook/move_does_not_exist_oracle');
      const notFound = desktop.page.getByTestId(TID.playbookNotFoundAlert);
      await expect(notFound).toBeVisible();
      await expect(notFound).toContainText('Move not found');
      await expect(byUi(notFound, UI.backToPlaybookLink)).toBeVisible();
    } finally {
      await desktop.close();
    }
  });

  test('[REQ-playbook-ui-010.S3] Playbook renders no row menus, reorder controls, review switches, or passive-submit writes', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const stress = await seedPlaybookStressProfile(request);

    const opened = await openContextPage(browser, {
      id: 'ABSENCE-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'mouse',
      profile: 'stress',
    });
    const mutatingRequests: string[] = [];
    opened.page.on('request', (req) => {
      if (
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method()) &&
        req.url().includes('/playbook')
      ) {
        mutatingRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    try {
      // 1. `/playbook` library absence checks
      await openPlaybookList(opened.page);
      await expect(opened.page.getByRole('switch')).toHaveCount(0);
      await expect(
        opened.page.getByRole('button', { name: /move up|move down|reorder/i }),
      ).toHaveCount(0);
      await expect(
        opened.page.getByTestId(TID.playbookMoveCard).locator('[aria-haspopup="menu"]'),
      ).toHaveCount(0);

      // 2. `/playbook/$moveId` detail absence checks (including building v5 and approved v1)
      await openPlaybookMove(opened.page, stress.primaryMove.id, STRESS_MOVE_NAME);
      await expect(opened.page.getByRole('switch')).toHaveCount(0);
      await expect(
        opened.page.getByRole('button', { name: /move up|move down|reorder/i }),
      ).toHaveCount(0);
      await expect(
        opened.page.getByRole('button', { name: /pause after .* for review|pause for review/i }),
      ).toHaveCount(0);

      for (const rowTid of [
        TID.moveSlotRow,
        TID.moveBeatRow,
        TID.moveChecklistRow,
        TID.moveUseRow,
      ]) {
        await expect(
          opened.page.getByTestId(rowTid).locator('[aria-haspopup="menu"]'),
          `row ${rowTid} must not render an overflow menu`,
        ).toHaveCount(0);
      }

      // Switch to building v5: live Timeline must have zero review switches
      await selectMantineOption(opened.page, byUi(opened.page, UI.moveVersionSelect), /v5\b/);
      await expect(byUi(opened.page, UI.moveActivitySection)).toBeVisible();
      await expect(opened.page.getByRole('switch')).toHaveCount(0);

      // Switch preview Variant & Preview source: must trigger zero API writes
      await selectMantineOption(opened.page, byUi(opened.page, UI.moveVersionSelect), /v1\b/);
      const preview = byUi(opened.page, UI.movePreviewSection);
      await selectMantineOption(opened.page, byUi(preview, UI.previewVariantSelect), 'compact');
      await selectMantineOption(
        opened.page,
        byUi(preview, UI.previewSourceSelect),
        /cut_stress_01/,
      );
      await opened.page.waitForTimeout(350);

      expect(
        mutatingRequests,
        'observing live steps or switching preview controls must send zero Playbook API writes',
      ).toEqual([]);
    } finally {
      await opened.close();
    }
  });
});
