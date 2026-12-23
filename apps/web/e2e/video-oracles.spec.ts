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
  expectSentenceCase,
  expectToastsClearOfDialog,
  expectTokenForms,
  expectTouchTargets44,
} from './support/oracles.js';
import { e2eSlot } from './support/stack.js';
import { apiUrl, readSettings, setCap } from './support/video.js';
import {
  VIDEO_PAIRWISE_CONTEXTS,
  seedVideoProfile,
  type VideoSeedResult,
} from './support/video-profiles.js';

/**
 * Video UI quality oracle & pairwise context suite (`specs/changes/video/test-list.md` TL-V021,
 * `REQ-video-ui-001`–`010`).
 *
 * Every locator uses registered `UI` (ARIA role + accessible name) or `TID` (`data-testid`)
 * identities from `apps/web/src/shared/ui/lib/test-ids.ts` — never CSS classes or raw tags.
 */

let originalCap: number;
let seededEpisodes: string[] = [];

async function seedTrackedProfile(
  ...args: Parameters<typeof seedVideoProfile>
): ReturnType<typeof seedVideoProfile> {
  const seed = await seedVideoProfile(...args);
  seededEpisodes.push(...seed.series.episodes.map((ep) => ep.id));
  return seed;
}

test.beforeEach(async ({ request }) => {
  originalCap = (await readSettings(request)).episodesInProduction;
  seededEpisodes = [];
});

test.afterEach(async ({ request }) => {
  for (const episodeId of seededEpisodes) {
    await request.post(`${apiUrl()}/episodes/${episodeId}/cancel`, { data: {} }).catch(() => null);
  }
  seededEpisodes = [];
  await setCap(request, originalCap);
});

const VIDEO_TABLET800_CONTEXTS: readonly ContextSpec[] = [
  {
    id: 'CTX-800-L',
    viewport: VIEWPORTS.tablet800,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'stress',
  },
  {
    id: 'CTX-800-D',
    viewport: VIEWPORTS.tablet800,
    colorScheme: 'dark',
    input: 'mouse',
    profile: 'stress',
  },
];

function byUi(root: Page | Locator, id: { role: string; name: string }, exact = false): Locator {
  return root.getByRole(id.role as Parameters<Page['getByRole']>[0], {
    name: id.name,
    ...(exact ? { exact: true } : {}),
  });
}

function episodeTitleOf(seed: VideoSeedResult, episodeId: string): string {
  const found = seed.series.episodes.find((ep) => ep.id === episodeId);
  if (!found) {
    throw new Error(`Expected episode ${episodeId} in seeded series ${seed.seriesId}`);
  }
  return found.title;
}

async function openSeriesPage(page: Page, seed: VideoSeedResult): Promise<void> {
  await page.goto(`/channels/${seed.channelId}/series/${seed.seriesId}`);
  await expect(byUi(page, UI.plannedEpisodesSection)).toBeVisible();
}

async function openEpisodePage(page: Page, episodeId: string, title: string): Promise<void> {
  await page.goto(`/episodes/${episodeId}`);
  await expect(byUi(page, UI.episodeDetailHeading(title))).toBeVisible();
}

async function openSettingsPage(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(byUi(page, UI.settingsHeading, true)).toBeVisible();
}

async function assertCoreLayoutOracles(page: Page, label: string): Promise<void> {
  await expectReflow(page, label);
  await expectNoClippedText(page, label);
  await expectNoInnerScrollbars(page, label);
  await expectTouchTargets44(page, label);
  await expectLayersInViewport(page, label);
}

/**
 * Runs a batch of pairwise contexts (`CTX-01`..`CTX-48`) across Series `Planned episodes`,
 * `/episodes/$episodeId`, and `/settings`, verifying layout, reflow, touch targets, row rhythm,
 * anchors, console cleanliness, and `expectAxeClean` on covering viewport × scheme pairs.
 */
async function runVideoContextBatch(
  browser: Parameters<typeof openContextPage>[0],
  contexts: readonly ContextSpec[],
  seed: VideoSeedResult,
): Promise<void> {
  const axeCovered = new Set<string>();
  const targetTitle = episodeTitleOf(seed, seed.episodeId);

  for (const spec of contexts) {
    const opened = await openContextPage(browser, spec);
    try {
      const ctxLabel = formatContext(spec);
      const axeKey = `${spec.viewport.width}-${spec.colorScheme}-${spec.profile}`;

      // 1. Series Planned episodes card
      await openSeriesPage(opened.page, seed);
      const plannedSection = byUi(opened.page, UI.plannedEpisodesSection);
      const episodeRows = plannedSection.getByTestId(TID.episodeRow);
      await expect(episodeRows.first(), `${ctxLabel}: expected planned episode rows`).toBeVisible();
      await assertCoreLayoutOracles(opened.page, `${ctxLabel} :: /series/$seriesId`);
      if ((await episodeRows.count()) >= 2) {
        // Below `md` the approved P4-R3 row is two lines (title, then pill / Produce / caret), so
        // one-line and equal-height rhythm apply from `md` up; gaps are checked at every width.
        const inline = spec.viewport.width >= 992;
        await expectRowRhythm(episodeRows, {
          label: `${ctxLabel} :: Planned episodes`,
          singleLine: inline,
          heights: inline,
        });
      }
      if (!axeCovered.has(axeKey)) {
        await expectAxeClean(opened.page, `${ctxLabel} :: /series/$seriesId`);
      }

      // 2. Episode detail (`/episodes/$episodeId` in held state with activity, steps, cuts, preview)
      await openEpisodePage(opened.page, seed.episodeId, targetTitle);
      await assertCoreLayoutOracles(opened.page, `${ctxLabel} :: /episodes/$episodeId`);
      await expectAnchorsResolve(opened.page, `${ctxLabel} :: /episodes/$episodeId`);

      for (const step of ['investigation', 'script', 'material', 'assembly'] as const) {
        const stepRows = opened.page
          .getByTestId(TID.episodeStepSection(step))
          .getByTestId(TID.episodeOutputRow);
        if ((await stepRows.count()) >= 2) {
          await expectRowRhythm(stepRows, { label: `${ctxLabel} :: Episode outputs ${step}` });
        }
      }
      const outputRows = opened.page.getByTestId(TID.episodeOutputRow);
      if ((await outputRows.count()) >= 2) {
        await expectRowRhythm(outputRows, { label: `${ctxLabel} :: Episode outputs`, gaps: false });
      }
      const cutRows = opened.page.getByTestId(TID.episodeCutRow);
      if ((await cutRows.count()) >= 2) {
        await expectRowRhythm(cutRows, { label: `${ctxLabel} :: Episode cuts` });
      }
      if (!axeCovered.has(axeKey)) {
        await expectAxeClean(opened.page, `${ctxLabel} :: /episodes/$episodeId`);
      }

      // 3. Production settings (`/settings`)
      await openSettingsPage(opened.page);
      await assertCoreLayoutOracles(opened.page, `${ctxLabel} :: /settings`);
      if (!axeCovered.has(axeKey)) {
        await expectAxeClean(opened.page, `${ctxLabel} :: /settings`);
        axeCovered.add(axeKey);
      }

      expect(opened.errors, `${ctxLabel}: unexpected console/page errors`).toEqual([]);
    } finally {
      await opened.close();
    }
  }
}

test.describe('Video UI quality oracles', () => {
  // Twelve contexts per test: a batch of twenty-four took 2.6-2.8 of its 3 minutes on CI, so any
  // extra control on the page pushed it over. The two halves cover the same forty-eight contexts.
  for (const [half, from] of [
    ['first half', 0],
    ['second half', 12],
  ] as const) {
    test(`[REQ-video-ui-010.S2] [REQ-video-ui-010.S4] [UIC-B4] [UIC-B7] [UIC-E3] [UIC-E4] [UIC-F3] [UIC-H7] pairwise nominal contexts (CTX-01..CTX-47 odd, ${half}) pass all layout, rhythm, and axe oracles`, async ({
      browser,
      request,
    }) => {
      test.setTimeout(180_000);
      const seed = await seedTrackedProfile(request, 'nominal', { namePrefix: 'ora_nom' });
      const nominalContexts = VIDEO_PAIRWISE_CONTEXTS.filter((c) => c.profile === 'nominal');
      expect(nominalContexts).toHaveLength(24);
      await runVideoContextBatch(browser, nominalContexts.slice(from, from + 12), seed);
    });

    test(`[REQ-video-ui-010.S2] [REQ-video-ui-010.S4] [UIC-B4] [UIC-B7] [UIC-F3] [UIC-H7] pairwise stress contexts (CTX-02..CTX-48 even, ${half}) pass all layout, rhythm, and axe oracles`, async ({
      browser,
      request,
    }) => {
      test.setTimeout(180_000);
      const seed = await seedTrackedProfile(request, 'stress', { namePrefix: 'ora_str' });
      const stressContexts = VIDEO_PAIRWISE_CONTEXTS.filter((c) => c.profile === 'stress');
      expect(stressContexts).toHaveLength(24);
      await runVideoContextBatch(browser, stressContexts.slice(from, from + 12), seed);
    });
  }

  test('[REQ-video-ui-003.S5] [REQ-video-ui-006.S3] [REQ-video-ui-007.S3] [UIC-B4] [UIC-H2] [UIC-H7] profile header, Cuts, and EpisodePlayer fit 320px, 768px, 800px tablet, and 1440px under stress data in light and dark', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedTrackedProfile(request, 'stress', { namePrefix: 'ora_800' });
    const title = episodeTitleOf(seed, seed.episodeId);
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
      ...VIDEO_TABLET800_CONTEXTS,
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
        await openEpisodePage(opened.page, seed.episodeId, title);
        await expectReflow(opened.page, label);
        await expectNoClippedText(opened.page, label);
        await expectAlignment(opened.page, label);

        const cutRows = opened.page.getByTestId(TID.episodeCutRow);
        await expectRowRhythm(cutRows, { label: `${label} :: Cuts` });

        const preview = byUi(opened.page, UI.episodePreviewSection);
        await expect(preview, `${label}: Episode preview region must be visible`).toBeVisible();
        const box = await preview.boundingBox();
        expect(box, `${label}: Episode preview has no bounding box`).not.toBeNull();
        expect(
          box!.x + box!.width,
          `${label}: Episode preview overflows viewport width (${spec.viewport.width}px)`,
        ).toBeLessThanOrEqual(spec.viewport.width + 1);

        const frame = preview.getByTestId(TID.episodePlayerFrame);
        await expect(frame).toHaveAttribute('data-preview-buffering', 'false');
        await expect(
          frame.locator('[data-preview-composition][data-preview-painted="true"]'),
        ).toBeVisible();
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-video-ui-003.S2] [REQ-video-ui-004.S1] [REQ-video-ui-004.S3] [UIC-E1] [UIC-G2] reachable episode states enforce activity visibility, sticky-header #steps anchor clearance, and failed popover focus', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const stress = await seedTrackedProfile(request, 'stress', { namePrefix: 'ora_st' });
    const boundary = await seedTrackedProfile(request, 'boundary', { namePrefix: 'ora_bd' });

    const opened = await openContextPage(browser, {
      id: 'STATES-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'mouse',
      profile: 'stress',
    });

    try {
      // Idle states (`planned`, `cancelled`, `done`) must omit EpisodeActivityZone (`G2`).
      for (const status of ['planned', 'cancelled', 'done'] as const) {
        const epId = stress.episodesByStatus[status]!;
        await openEpisodePage(opened.page, epId, episodeTitleOf(stress, epId));
        await expect(
          opened.page.getByTestId(TID.episodeActivity),
          `${status} episode must not render EpisodeActivityZone`,
        ).toHaveCount(0);
      }

      // `held` state: Review outputs anchor must scroll `#steps` clear of the sticky header.
      await openEpisodePage(
        opened.page,
        stress.episodeId,
        episodeTitleOf(stress, stress.episodeId),
      );
      const activity = byUi(opened.page, UI.episodeActivitySection);
      await expect(activity).toBeVisible();
      await expectAnchorsResolve(opened.page, 'held :: #steps');
      await byUi(activity, UI.reviewOutputsLink).click();
      await expect(opened.page).toHaveURL(/#steps$/);
      const headerBottom = await byUi(opened.page, UI.appHeader).evaluate(
        (el) => el.getBoundingClientRect().bottom,
      );
      const stepsTop = await byUi(opened.page, UI.episodeStepsSection).evaluate(
        (el) => el.getBoundingClientRect().top,
      );
      expect(
        stepsTop,
        `#steps top (${stepsTop}px) must sit below sticky header bottom (${headerBottom}px)`,
      ).toBeGreaterThanOrEqual(headerBottom - 1);

      // Transient `failed` state: shows failedTask Code, clickable Retry, and click-only (i) popover.
      const transientFailedId = stress.episodesByStatus.failed!;
      await openEpisodePage(
        opened.page,
        transientFailedId,
        episodeTitleOf(stress, transientFailedId),
      );
      await expect(opened.page.getByTestId(TID.episodeFailedTaskCode)).toContainText(
        'episode.script.draft',
      );
      await expect(
        byUi(opened.page.getByTestId(TID.episodeActivity), UI.episodeRetryButton),
      ).toBeVisible();

      const statusInfo = byUi(opened.page, UI.episodeStatusInfoButton);
      await statusInfo.hover();
      await expect(opened.page.getByTestId(TID.statusRefusalPopover)).toHaveCount(0);
      await statusInfo.focus();
      await opened.page.keyboard.press('Enter');
      await expect(opened.page.getByTestId(TID.statusRefusalPopover)).toBeVisible();
      await expectLayersInViewport(opened.page, 'failed status popover');
      await opened.page.keyboard.press('Escape');
      await expect(statusInfo).toBeFocused();

      // Checklist-exhausted `failed` state: hides Retry.
      const exhaustedFailedId = boundary.episodesByStatus.failed!;
      await openEpisodePage(
        opened.page,
        exhaustedFailedId,
        episodeTitleOf(boundary, exhaustedFailedId),
      );
      await expect(opened.page.getByTestId(TID.episodeFailedTaskCode)).toContainText(
        'episode.script.draft',
      );
      await expect(
        byUi(opened.page.getByTestId(TID.episodeActivity), UI.episodeRetryButton),
      ).toHaveCount(0);
    } finally {
      await opened.close();
    }
  });

  test('[REQ-video-ui-008.S4] [REQ-video-ui-010.S4] [UIC-A6] [UIC-B2] [UIC-G5] Video drawers render as bottom sheets on mobile with pinned footer and body-only scroll across viewports', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedTrackedProfile(request, 'nominal', { namePrefix: 'ora_mod' });
    const title = episodeTitleOf(seed, seed.episodeId);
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
        await openEpisodePage(opened.page, seed.episodeId, title);

        // No inline rework form or inline custom-field inputs on the page (`RULE-one-view`).
        await expect(byUi(opened.page, UI.reworkNotesInput)).toHaveCount(0);

        // 1. Rework step modal
        const reworkButton = byUi(opened.page, UI.reworkStepButton('Script'));
        await expect(reworkButton).toBeVisible();
        await reworkButton.click();
        const reworkModal = byUi(opened.page, UI.reworkStepModal);
        await expect(reworkModal).toBeVisible();
        await drawerEntered(reworkModal);
        if (mobile) {
          const bounds = await reworkModal.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.x).toBeCloseTo(0, 0);
          expect(bounds!.width).toBeCloseTo(viewport.width, 0);
          expect(bounds!.y).toBeGreaterThan(0);
          expect(bounds!.y + bounds!.height).toBeCloseTo(viewport.height, 0);
        }
        await expectModalFooterVisible(opened.page, `${label} :: Rework step`);
        await expectNoInnerScrollbars(opened.page, `${label} :: Rework step`);
        await expectReflow(opened.page, `${label} :: Rework step`);
        await expectToastsClearOfDialog(opened.page, `${label} :: Rework step`);
        await opened.page.keyboard.press('Escape');
        await expect(reworkModal).toHaveCount(0);

        // 2. Edit fields modal
        await byUi(opened.page, UI.editEpisodeFieldsButton).click();
        const fieldsModal = byUi(opened.page, UI.editEpisodeFieldsModal);
        await expect(fieldsModal).toBeVisible();
        await drawerEntered(fieldsModal);
        if (mobile) {
          const bounds = await fieldsModal.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.x).toBeCloseTo(0, 0);
          expect(bounds!.width).toBeCloseTo(viewport.width, 0);
          expect(bounds!.y).toBeGreaterThan(0);
          expect(bounds!.y + bounds!.height).toBeCloseTo(viewport.height, 0);
        }
        await expectModalFooterVisible(opened.page, `${label} :: Edit fields`);
        await expectNoInnerScrollbars(opened.page, `${label} :: Edit fields`);
        await expectReflow(opened.page, `${label} :: Edit fields`);
        await expectToastsClearOfDialog(opened.page, `${label} :: Edit fields`);
        await opened.page.keyboard.press('Escape');
        await expect(fieldsModal).toHaveCount(0);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-video-ui-008.S4] [REQ-video-ui-009.S1] [UIC-C4] Video page toasts dock top-left on desktop (1440px) and under the header on mobile (375px)', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedTrackedProfile(request, 'nominal', { namePrefix: 'ora_toast' });
    const title = episodeTitleOf(seed, seed.episodeId);

    for (const viewport of [VIEWPORTS.desktop1440, VIEWPORTS.mobile375] as const) {
      const opened = await openContextPage(browser, {
        id: `TOAST-${viewport.width}`,
        viewport,
        colorScheme: 'light',
        input: isBelowSm(viewport) ? 'touch' : 'mouse',
        profile: 'nominal',
      });
      try {
        const label = `Video page toast @ ${viewport.width}px`;
        // Save sends changes only, so each viewport needs a value the server does not hold yet.
        const cap = viewport === VIEWPORTS.desktop1440 ? '4' : '5';

        // 1. Trigger a real Production settings save -> page toast `Episodes in production set to <cap>`
        await openSettingsPage(opened.page);
        const capInput = byUi(opened.page, UI.episodesInProductionInput);
        await expect(capInput).toBeVisible();
        await capInput.fill(cap);
        await byUi(opened.page, UI.saveSettingsButton, true).click();
        await expect(
          opened.page
            .getByTestId(TID.toastItem)
            .filter({ hasText: `Episodes in production set to ${cap}` }),
        ).toBeVisible();
        await expectToastsTopLeft(opened.page, `${label} :: /settings`);

        // 2. Trigger a real Rework step submission -> page toast `Rework started`
        await openEpisodePage(opened.page, seed.episodeId, title);
        await byUi(opened.page, UI.reworkStepButton('Script')).click();
        const modal = byUi(opened.page, UI.reworkStepModal);
        await byUi(modal, UI.reworkNotesInput).fill('Clarify the debt schedule in step two.');
        await byUi(modal, UI.startEpisodeReworkButton).click();
        await expect(modal).toHaveCount(0);
        await expect(
          opened.page.getByTestId(TID.toastItem).filter({ hasText: 'Rework started' }),
        ).toBeVisible();
        await expectToastsTopLeft(opened.page, `${label} :: /episodes/$episodeId`);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-video-ui-006.S2] [REQ-video-ui-010.S1] [REQ-video-ui-010.S2] [UIC-H3] [UIC-H7] token forms, min font size, and expanded row rhythm hold across light and dark', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedTrackedProfile(request, 'stress', { namePrefix: 'ora_tok' });
    const title = episodeTitleOf(seed, seed.episodeId);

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

        await openSeriesPage(opened.page, seed);
        await expectTokenForms(opened.page, `${label} :: /series/$seriesId`);
        await expectMinFontSize(opened.page, `${label} :: /series/$seriesId`);

        await openEpisodePage(opened.page, seed.episodeId, title);
        await expectTokenForms(opened.page, `${label} :: /episodes/$episodeId`);
        await expectMinFontSize(opened.page, `${label} :: /episodes/$episodeId`);

        // Expand an output row and a cut row via Enter; verify no inner scrollbars and no counts in Show more/less.
        const outputToggle = byUi(opened.page, UI.episodeStepsSection)
          .getByTestId(TID.rowToggle)
          .first();
        await expect(outputToggle).toBeVisible();
        await outputToggle.focus();
        await opened.page.keyboard.press('Enter');
        await expect(outputToggle).toHaveAttribute('aria-expanded', 'true');
        await expectNoInnerScrollbars(opened.page, `${label} :: expanded output row`);

        const cutsSection = byUi(opened.page, UI.episodeCutsSection);
        const showMore = byUi(cutsSection, UI.showMoreButton);
        await expect(showMore).toBeVisible();
        await showMore.click();
        await expect(byUi(cutsSection, UI.showLessButton)).toBeVisible();

        const cutToggle = cutsSection.getByTestId(TID.rowToggle).first();
        await cutToggle.focus();
        await opened.page.keyboard.press('Enter');
        await expect(cutToggle).toHaveAttribute('aria-expanded', 'true');
        await expectNoInnerScrollbars(opened.page, `${label} :: expanded cut row`);

        await openSettingsPage(opened.page);
        await expectTokenForms(opened.page, `${label} :: /settings`);
        await expectMinFontSize(opened.page, `${label} :: /settings`);
      } finally {
        await opened.close();
      }
    }
  });

  test('[REQ-video-ui-010.S4] [UIC-F3] [UIC-F5] [UIC-F6] OS dark preference, colour scheme toggle persistence, and prefers-reduced-motion hold on Video routes', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const seed = await seedTrackedProfile(request, 'nominal', { namePrefix: 'ora_thm' });
    const title = episodeTitleOf(seed, seed.episodeId);

    const darkContext = await browser.newContext({
      baseURL: e2eSlot().webUrl,
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    const page = await darkContext.newPage();
    try {
      await openSettingsPage(page);
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'dark');
      await expectAxeClean(page, 'OS-dark first load :: /settings');

      await byUi(page, UI.colorSchemeToggle).click();
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'light');
      await page.reload();
      await expect(byUi(page, UI.settingsHeading, true)).toBeVisible();
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'light');
      await expectAxeClean(page, 'toggled light after reload :: /settings');

      await openEpisodePage(page, seed.episodeId, title);
      await expect(page.locator(':root')).toHaveAttribute('data-mantine-color-scheme', 'light');
      await expectAxeClean(page, 'persisted light :: /episodes/$episodeId');
    } finally {
      await darkContext.close();
    }
  });

  test('[REQ-video-ui-010.S3] [UIC-C6] [UIC-D1] [UIC-D3] [UIC-D5] [UIC-D6] [UIC-E6] [UIC-H4] click-only explanations return focus on Escape, copy is concise, and hover is colour-only', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedTrackedProfile(request, 'nominal', { namePrefix: 'ora_exp' });
    const title = episodeTitleOf(seed, seed.episodeId);

    const opened = await openContextPage(browser, {
      id: 'EXPLAIN-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'mouse',
      profile: 'nominal',
    });
    try {
      // 1. `/settings` click-only (i), hover colour-only, concise copy
      await openSettingsPage(opened.page);
      await expectNoHoverOnlyLayers(opened.page, '/settings');
      await expectHoverColourOnly(opened.page, '/settings');
      await expectNoCounts(opened.page, '/settings');
      await expectSentenceCase(opened.page, '/settings');

      const settingsInfo = byUi(opened.page, UI.settingsInfoButton);
      await expect(settingsInfo).toBeVisible();
      await settingsInfo.focus();
      await opened.page.keyboard.press('Enter');
      await expectLayersInViewport(opened.page, 'About production settings open');
      await opened.page.keyboard.press('Escape');
      await expect(settingsInfo).toBeFocused();

      // 2. `/episodes/$episodeId` click-only (i), hover colour-only, concise copy
      await openEpisodePage(opened.page, seed.episodeId, title);
      await expectNoHoverOnlyLayers(opened.page, '/episodes/$episodeId');
      await expectHoverColourOnly(opened.page, '/episodes/$episodeId');
      await expectNoCounts(opened.page, '/episodes/$episodeId');
      await expectSentenceCase(opened.page, '/episodes/$episodeId', {
        ignoreTexts: [title, seed.series.channel.name],
      });

      for (const trigger of [UI.episodeStepsInfoButton, UI.episodePreviewInfoButton]) {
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

  test('[REQ-video-ui-001.S1] [REQ-video-ui-001.S2] [REQ-video-ui-001.S3] [REQ-video-ui-010.S4] [UIC-B5] [UIC-E2] mobile Burger nav, 200% zoom, focus clearance, D15 switcher, document titles, and NOT_FOUND recovery hold', async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedTrackedProfile(request, 'nominal', { namePrefix: 'ora_nav' });
    const title = episodeTitleOf(seed, seed.episodeId);

    // 1. Mobile 320px Burger nav opens Settings without channel and closes on route selection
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
      const settingsNav = byUi(mobile.page, UI.settingsNav);
      await expect(settingsNav).toBeVisible();
      await settingsNav.click();
      await expect(mobile.page).toHaveURL(/\/settings$/);
      await expect(byUi(mobile.page, UI.settingsHeading, true)).toBeVisible();
      await expect(settingsNav).toBeHidden();
      await expectReflow(mobile.page, '320px after Burger nav to /settings');
      await expectTouchTargets44(mobile.page, '320px /settings');
      await expectFocusNotObscured(mobile.page, '320px /settings');
    } finally {
      await mobile.close();
    }

    // 2. Desktop: document titles, no 404s, focus clearance, D15 switcher on /episodes/$id & /settings, 200% zoom, NOT_FOUND
    const desktop = await openContextPage(browser, {
      id: 'A11Y-1440-L',
      viewport: VIEWPORTS.desktop1440,
      colorScheme: 'light',
      input: 'keyboard',
      profile: 'nominal',
    });
    try {
      await openSettingsPage(desktop.page);
      await expectDocumentTitleAndNo404s(desktop.page, '/settings', {
        expectedTitle: /^Settings — All-in-One Studio/,
      });
      await expectFocusNotObscured(desktop.page, '1440px /settings');

      await openEpisodePage(desktop.page, seed.episodeId, title);
      await expectDocumentTitleAndNo404s(desktop.page, '/episodes/$episodeId', {
        expectedTitle: /All-in-One Studio/,
      });
      await expectFocusNotObscured(desktop.page, '1440px /episodes/$episodeId');

      // D15 channel switcher synced to episode.channelId and Series nav enabled
      await expect(byUi(desktop.page, UI.channelSwitcher)).toHaveValue(seed.series.channel.name);
      await expect(byUi(desktop.page, UI.seriesNav)).toHaveAttribute(
        'href',
        `/channels/${seed.channelId}/series`,
      );

      // 200% zoom check (720px effective width at 2x scale)
      await desktop.page.setViewportSize({ width: 720, height: 450 });
      await expectReflow(desktop.page, '200% zoom /episodes/$episodeId');
      await expectNoClippedText(desktop.page, '200% zoom /episodes/$episodeId');

      // NOT_FOUND state (`REQ-video-ui-003.S4`)
      await desktop.page.goto('/episodes/ep_does_not_exist_oracle');
      const notFound = desktop.page.getByTestId(TID.episodeNotFoundAlert);
      await expect(notFound).toBeVisible();
      await expect(notFound).toContainText('Episode not found');
    } finally {
      await desktop.close();
    }
  });

  test('[REQ-video-ui-005.S4] [REQ-video-ui-010.S1] Video routes render no review switches, reorder controls, row menus, inline Delete episode, or passive-submit writes', async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const stress = await seedTrackedProfile(request, 'stress', { namePrefix: 'ora_abs' });
    const title = episodeTitleOf(stress, stress.episodeId);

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
        (req.url().includes('/episodes') || req.url().includes('/production'))
      ) {
        mutatingRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    try {
      // 1. Series Planned episodes absence checks
      await openSeriesPage(opened.page, stress);
      const plannedSection = byUi(opened.page, UI.plannedEpisodesSection);
      await expect(plannedSection.getByRole('switch')).toHaveCount(0);
      await expect(
        plannedSection.getByRole('button', { name: /move up|move down|reorder/i }),
      ).toHaveCount(0);
      await expect(
        plannedSection.getByTestId(TID.episodeRow).locator('[aria-haspopup="menu"]'),
      ).toHaveCount(0);

      // 2. Episode detail absence checks
      await openEpisodePage(opened.page, stress.episodeId, title);
      await expect(opened.page.getByRole('switch')).toHaveCount(0);
      await expect(
        opened.page.getByRole('button', { name: /move up|move down|reorder/i }),
      ).toHaveCount(0);
      await expect(
        opened.page.getByRole('button', { name: /pause after .* for review|pause for review/i }),
      ).toHaveCount(0);
      await expect(byUi(opened.page, UI.deleteEntityButton('episode'))).toHaveCount(0);

      for (const rowTid of [TID.episodeOutputRow, TID.episodeCutRow]) {
        await expect(
          opened.page.getByTestId(rowTid).locator('[aria-haspopup="menu"]'),
          `row ${rowTid} must not render an overflow menu`,
        ).toHaveCount(0);
      }

      // 3. Settings absence checks
      await openSettingsPage(opened.page);
      await expect(opened.page.getByRole('switch')).toHaveCount(0);

      await opened.page.waitForTimeout(350);
      expect(
        mutatingRequests,
        'observing Video pages without submitting must send zero API writes',
      ).toEqual([]);
    } finally {
      await opened.close();
    }
  });
});
