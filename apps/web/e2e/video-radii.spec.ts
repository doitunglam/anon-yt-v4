import type { Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { expectNoTouchingRadii } from './support/oracles/radii.js';
import { apiUrl, readSettings, setCap } from './support/video.js';
import { seedVideoProfile } from './support/video-profiles.js';

/**
 * Corner radii & spacing (`RULE-no-touching-radii`, `docs/ui-checklist.md` H8, `[UIC-H8]`)
 * for Video UI routes (`PlannedEpisodesCard`, `EpisodeDetailPage` including below-the-fold
 * `Steps`, `Episode preview`, and `Cuts`, `ReworkStepModal`, `EditEpisodeFieldsModal`, failed
 * status popover, and `ProductionSettingsPage`) at `320×640`, `768×1024`, and `1440×900` in
 * light & dark.
 */

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

const SCHEMES = ['light', 'dark'] as const;

let originalCap: number;
let seededEpisodes: string[] = [];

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

async function setContext(
  page: Page,
  viewport: { width: number; height: number },
  scheme: 'light' | 'dark',
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: scheme });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme')),
    )
    .toBe(scheme);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test.describe('Video UI corner radii and spacing oracle', () => {
  test('[UIC-H8] live Series PlannedEpisodes, EpisodeDetail sections, modals, popovers, and ProductionSettings keep clean radii at 320/768/1440 in light & dark', async ({
    page,
    request,
  }) => {
    const seed = await seedVideoProfile(request, 'stress');
    seededEpisodes.push(...seed.series.episodes.map((ep) => ep.id));
    const heldId = seed.episodesByStatus.held!;
    const failedId = seed.episodesByStatus.failed!;
    const heldEp = seed.series.episodes.find((ep) => ep.id === heldId)!;
    const failedEp = seed.series.episodes.find((ep) => ep.id === failedId)!;

    // 1. SeriesDetailPage PlannedEpisodesCard
    await page.goto(`/channels/${seed.channelId}/series/${seed.seriesId}`);
    const plannedCard = page.getByRole(UI.plannedEpisodesSection.role, {
      name: UI.plannedEpisodesSection.name,
    });
    await expect(plannedCard).toBeVisible();
    for (const scheme of SCHEMES) {
      for (const viewport of VIEWPORTS) {
        await setContext(page, viewport, scheme);
        await plannedCard.scrollIntoViewIfNeeded();
        await expectNoTouchingRadii(
          page,
          `planned-episodes ${viewport.width}x${viewport.height} ${scheme}`,
          { scope: plannedCard },
        );
      }
    }

    // 2. Held EpisodeDetailPage (header + activity + Steps + Episode preview + Cuts + Rework modal)
    await page.goto(`/episodes/${heldId}`);
    await expect(
      page.getByRole(UI.episodeDetailHeading(heldEp.title).role, {
        name: UI.episodeDetailHeading(heldEp.title).name,
      }),
    ).toBeVisible();
    const stepsSection = page.getByRole(UI.episodeStepsSection.role, {
      name: UI.episodeStepsSection.name,
    });
    const previewSection = page.getByRole(UI.episodePreviewSection.role, {
      name: UI.episodePreviewSection.name,
    });
    const cutsSection = page.getByRole(UI.episodeCutsSection.role, {
      name: UI.episodeCutsSection.name,
    });
    for (const scheme of SCHEMES) {
      for (const viewport of VIEWPORTS) {
        await setContext(page, viewport, scheme);
        await page.evaluate(() => window.scrollTo(0, 0));
        await expectNoTouchingRadii(
          page,
          `episode-held-top ${viewport.width}x${viewport.height} ${scheme}`,
        );
        await stepsSection.scrollIntoViewIfNeeded();
        await expectNoTouchingRadii(
          page,
          `episode-held-steps ${viewport.width}x${viewport.height} ${scheme}`,
          { scope: stepsSection },
        );
        await previewSection.scrollIntoViewIfNeeded();
        await expectNoTouchingRadii(
          page,
          `episode-preview ${viewport.width}x${viewport.height} ${scheme}`,
          { scope: previewSection },
        );
        await cutsSection.scrollIntoViewIfNeeded();
        await expectNoTouchingRadii(
          page,
          `episode-cuts ${viewport.width}x${viewport.height} ${scheme}`,
          { scope: cutsSection },
        );
      }
    }

    // Rework step modal across 320 / 768 / 1440
    await setContext(page, VIEWPORTS[1], 'light');
    await stepsSection
      .getByRole(UI.reworkStepButton('Script').role, { name: UI.reworkStepButton('Script').name })
      .click();
    const reworkDialog = page.getByRole(UI.reworkStepModal.role, {
      name: UI.reworkStepModal.name,
    });
    await expect(reworkDialog).toBeVisible();
    for (const viewport of VIEWPORTS) {
      await setContext(page, viewport, viewport.width === 320 ? 'dark' : 'light');
      await expectNoTouchingRadii(
        page,
        `rework-step-modal ${viewport.width}x${viewport.height}`,
        { scope: reworkDialog },
      );
    }
    await reworkDialog
      .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
      .click();

    // 3. Failed EpisodeDetailPage (status popover + Edit fields modal)
    await page.goto(`/episodes/${failedId}`);
    await expect(
      page.getByRole(UI.episodeDetailHeading(failedEp.title).role, {
        name: UI.episodeDetailHeading(failedEp.title).name,
      }),
    ).toBeVisible();
    await setContext(page, VIEWPORTS[0], 'dark');
    await page
      .getByRole(UI.episodeStatusInfoButton.role, { name: UI.episodeStatusInfoButton.name })
      .click();
    const refusalPopover = page.getByTestId(TID.statusRefusalPopover);
    await expect(refusalPopover).toBeVisible();
    await expectNoTouchingRadii(page, 'episode-status-popover 320x640 dark', {
      scope: refusalPopover,
    });
    await page.keyboard.press('Escape');

    await page
      .getByRole(UI.editEpisodeFieldsButton.role, { name: UI.editEpisodeFieldsButton.name })
      .click();
    const fieldsDialog = page.getByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    await expect(fieldsDialog).toBeVisible();
    for (const viewport of VIEWPORTS) {
      await setContext(page, viewport, viewport.width === 320 ? 'dark' : 'light');
      await expectNoTouchingRadii(
        page,
        `edit-episode-fields-modal ${viewport.width}x${viewport.height}`,
        { scope: fieldsDialog },
      );
    }
    await fieldsDialog
      .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
      .click();

    // 4. ProductionSettingsPage
    await page.goto('/settings');
    await expect(
      page.getByRole(UI.settingsHeading.role, { name: UI.settingsHeading.name }),
    ).toBeVisible();
    for (const scheme of SCHEMES) {
      for (const viewport of VIEWPORTS) {
        await setContext(page, viewport, scheme);
        await expectNoTouchingRadii(
          page,
          `production-settings ${viewport.width}x${viewport.height} ${scheme}`,
        );
      }
    }
  });
});
