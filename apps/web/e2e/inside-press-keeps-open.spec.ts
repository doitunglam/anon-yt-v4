import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { openChannelDetail, openEditChannelModal } from './support/app.js';
import { expectNoTouchingRadii } from './support/oracles/radii.js';
import {
  byId,
  checklistRows,
  episodeRows,
  expectSeriesStatus,
  generatePlan,
  ideaRows,
  openSeriesDetail,
} from './support/series-detail.js';
import { createFinanceChannel, createSeries } from './support/series.js';
import { apiUrl, readSettings, setCap } from './support/video.js';
import { seedVideoProfile } from './support/video-profiles.js';

/**
 * Real-browser regression tests for `RULE-inside-press-keeps-open`:
 * clicking non-focusable content inside an open/editing region (Key agents see `<Code>`,
 * ChannelSwitcher dropdown padding, and opened Series disclosure row text) keeps the region open.
 */

test('[RULE-inside-press-keeps-open] AttributeTable stays in edit mode when pressing Key agents see and enters edit mode when pressing a resting row cell', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Inside Click Channel',
    niche: 'finance',
    description: 'Plain-English filings.',
  });

  await openChannelDetail(page, channel.id, 'Inside Click Channel');
  const modal = await openEditChannelModal(page);
  const rows = modal.getByTestId(TID.attributeRow);
  const first = rows.nth(0);
  const second = rows.nth(1);

  await first.getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }).click();
  await expect(first).toHaveAttribute('data-expanded', 'true');

  // Click non-focusable Key agents see label and <Code> text inside the editing row.
  await first.getByText('Key agents see', { exact: true }).click();
  await expect(first).toHaveAttribute('data-expanded', 'true');
  await first.getByText('target-audience', { exact: true }).click();
  await expect(first).toHaveAttribute('data-expanded', 'true');

  // Click a read-only part (the trailing cell padding box, avoiding buttons) of a resting row.
  const secondActionCell = second.getByRole('cell').last();
  const cellBox = await secondActionCell.boundingBox();
  expect(cellBox).not.toBeNull();
  await page.mouse.click(cellBox!.x + 2, cellBox!.y + 2);
  await expect(second).toHaveAttribute('data-expanded', 'true');
  await expect(first).toHaveAttribute('data-expanded', 'false');

  // Click outside the table (non-focusable heading) -> collapses editing row.
  await modal.getByRole('heading', { name: 'Channel fields' }).click();
  await expect(second).toHaveAttribute('data-expanded', 'false');
});

test('[RULE-inside-press-keeps-open] [UIC-E2] [UIC-H8] AttributeTable Escape closes Select before row, then keeps focus and clean radii on the resting cell', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Escape Focus Channel',
    niche: 'finance',
    description: 'Plain-English filings.',
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await openChannelDetail(page, channel.id, 'Escape Focus Channel');
  await page
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  const modal = page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
  await expect(modal).toBeVisible();

  const firstRow = modal.getByTestId(TID.attributeRow).first();
  const nameInput = firstRow.getByRole(UI.attributeNameInput.role, {
    name: UI.attributeNameInput.name,
  });
  await nameInput.fill('Core thesis edited');
  await expect(firstRow).toHaveAttribute('data-expanded', 'true');

  // Open Filled by Select inside the dirty editing row.
  const filledBy = firstRow.getByRole(UI.attributeFilledBySelect('Core thesis edited').role, {
    name: UI.attributeFilledBySelect('Core thesis edited').name,
  });
  await filledBy.click();
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();

  // First Escape closes Select; the editing row stays open.
  await page.keyboard.press('Escape');
  await expect(listbox).toHaveCount(0);
  await expect(firstRow).toHaveAttribute('data-expanded', 'true');

  // Second Escape collapses the row (while dirty confirm keeps the modal open) and keeps focus on Filled by.
  await page.keyboard.press('Escape');
  await expect(firstRow).toHaveAttribute('data-expanded', 'false');
  await expect(filledBy).toBeFocused();

  const focusMetrics = await filledBy.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      isBody: document.activeElement === document.body,
      matchesFocusVisible: el.matches(':focus-visible'),
      outlineStyle: cs.outlineStyle,
      outlineWidth: parseFloat(cs.outlineWidth),
      outlineOffset: parseFloat(cs.outlineOffset),
      borderRadius: cs.borderRadius,
    };
  });
  expect(focusMetrics.isBody).toBe(false);
  expect(focusMetrics.matchesFocusVisible).toBe(true);
  expect(focusMetrics.outlineStyle).toBe('solid');
  expect(focusMetrics.outlineWidth).toBeGreaterThanOrEqual(1.5);
  expect(focusMetrics.outlineOffset).toBeLessThan(0);
  expect(focusMetrics.borderRadius).toBe('0px');

  await expectNoTouchingRadii(page, 'edit-fields-resting-focused-cell 1440x900', { scope: modal });
});

test('[RULE-inside-press-keeps-open] ChannelSwitcher stays open when clicking empty notice or dropdown padding', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Alpha Channel',
    niche: 'custom',
    description: 'Test channel.',
  });

  await page.goto(`/channels/${channel.id}`);
  const switcher = page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  await switcher.click();
  await switcher.fill('zzz-no-match');

  const empty = page.getByText('No channel by that name', { exact: true });
  await expect(empty).toBeVisible();
  await empty.click();
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await expect(switcher).toHaveValue('zzz-no-match');

  // Click the outer 4px padding of the dropdown container (just outside the listbox inside the dropdown).
  const listbox = page.getByRole('listbox', { name: UI.channelSwitcher.name });
  const box = await listbox.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + 2, box!.y - 2);
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await expect(switcher).toHaveValue('zzz-no-match');

  // Click outside on the page heading area -> closes and restores current channel label.
  await page.mouse.click(10, 120);
  await expect(switcher).toHaveAttribute('aria-expanded', 'false');
  await expect(switcher).toHaveValue('Alpha Channel');
});

test('[RULE-inside-press-keeps-open] Series checklist, proposed-idea, and planned-episode disclosures stay open when clicking opened text', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Inside Click Series');
  const series = await createSeries(request, channel.id, {
    title: 'Inside Click Series',
    topic: 'Lease accounting',
  });
  await openSeriesDetail(page, channel.id, series.id, 'Inside Click Series');
  await generatePlan(page, series.id);
  await expectSeriesStatus(page, 'Proposed');

  // Checklist row
  const checkRow = checklistRows(page).first();
  const checkToggle = checkRow.getByTestId(TID.rowToggle);
  await checkToggle.click();
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'true');
  await checkToggle.click({ position: { x: 40, y: 12 } });
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'true');
  await checkRow.getByTestId(TID.rowCaret).click();
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'false');

  // Proposed slate idea row
  const ideaRow = ideaRows(page).first();
  const ideaToggle = ideaRow.getByTestId(TID.rowToggle);
  await ideaToggle.click();
  await expect(ideaToggle).toHaveAttribute('aria-expanded', 'true');
  await ideaToggle.click({ position: { x: 40, y: 12 } });
  await expect(ideaToggle).toHaveAttribute('aria-expanded', 'true');
  await ideaRow.getByTestId(TID.rowCaret).click();
  await expect(ideaToggle).toHaveAttribute('aria-expanded', 'false');

  // Approve -> Planned episode row
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  const episodeRow = episodeRows(page).first();
  const episodeToggle = episodeRow.getByTestId(TID.rowToggle);
  await episodeToggle.click();
  await expect(episodeToggle).toHaveAttribute('aria-expanded', 'true');
  const questionText = await episodeRow.getByTestId(TID.episodeQuestion).textContent();
  await page.getByText(questionText!.trim()).last().click();
  await expect(episodeToggle).toHaveAttribute('aria-expanded', 'true');
  await episodeRow.getByTestId(TID.rowCaret).click();
  await expect(episodeToggle).toHaveAttribute('aria-expanded', 'false');
});

test('[RULE-inside-press-keeps-open] Video popovers, output/cut disclosures, and planned-episode disclosures stay open on inside press', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const originalCap = (await readSettings(request)).episodesInProduction;
  const seed = await seedVideoProfile(request, 'stress');
  try {
    const failedEpisodeId = seed.episodesByStatus.failed!;
    const heldEpisodeId = seed.episodesByStatus.held!;
    const failedEpisode = seed.series.episodes.find((ep) => ep.id === failedEpisodeId)!;
    const heldEpisode = seed.series.episodes.find((ep) => ep.id === heldEpisodeId)!;

    // 1. PlannedEpisodesCard on SeriesDetailPage: clicking opened question/pitch detail keeps row open.
    const firstEpRes = await request.get(`${apiUrl()}/episodes/${seed.series.episodes[0]!.id}`);
    const firstEpDetail = (await firstEpRes.json()) as { question: string };
    await page.goto(`/channels/${seed.channelId}/series/${seed.seriesId}`);
    const plannedRow = page.getByTestId(TID.episodeRow).first();
    const plannedToggle = plannedRow.getByTestId(TID.rowToggle);
    await plannedToggle.click();
    await expect(plannedToggle).toHaveAttribute('aria-expanded', 'true');
    await page.getByText(firstEpDetail.question).last().click();
    await expect(plannedToggle).toHaveAttribute('aria-expanded', 'true');
    await plannedToggle.click();
    await expect(plannedToggle).toHaveAttribute('aria-expanded', 'false');

    // 2. Failed EpisodeDetailPage: status refusal popover stays open on inside press, closes on outside press & Escape.
    await page.goto(`/episodes/${failedEpisodeId}`);
    await expect(
      page.getByRole(UI.episodeDetailHeading(failedEpisode.title).role, {
        name: UI.episodeDetailHeading(failedEpisode.title).name,
      }),
    ).toBeVisible();

    const statusInfoBtn = page.getByRole(UI.episodeStatusInfoButton.role, {
      name: UI.episodeStatusInfoButton.name,
    });
    await statusInfoBtn.click();
    const refusalPopover = page.getByTestId(TID.statusRefusalPopover);
    await expect(refusalPopover).toBeVisible();
    await refusalPopover.click();
    await expect(refusalPopover).toBeVisible();

    // Click outside on the Production activity heading closes popover.
    await page
      .getByRole(UI.episodeActivitySection.role, { name: UI.episodeActivitySection.name })
      .click();
    await expect(refusalPopover).toHaveCount(0);

    // Reopen and close with Escape -> focus returns to trigger.
    await statusInfoBtn.click();
    await expect(refusalPopover).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(refusalPopover).toHaveCount(0);
    await expect(statusInfoBtn).toBeFocused();

    // 3. Edit fields modal: field InfoTip stays open on inside press, closes on outside click without closing modal.
    await page
      .getByRole(UI.editEpisodeFieldsButton.role, { name: UI.editEpisodeFieldsButton.name })
      .click();
    const fieldsModal = page.getByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    const firstField = fieldsModal.getByTestId(TID.episodeFieldRow).first();
    const fieldInfoBtn = firstField.getByRole('button', { name: /^About / });
    await fieldInfoBtn.click();
    const fieldPopover = page.getByTestId(TID.infoTipPopover);
    await expect(fieldPopover).toBeVisible();
    await fieldPopover.click();
    await expect(fieldPopover).toBeVisible();
    await expect(fieldsModal).toBeVisible();

    await fieldsModal.getByRole('heading', { name: UI.editEpisodeFieldsModal.name }).click();
    await expect(fieldPopover).toHaveCount(0);
    await expect(fieldsModal).toBeVisible();
    await fieldsModal
      .getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name })
      .click();
    await expect(fieldsModal).toHaveCount(0);

    // 4. Held EpisodeDetailPage: output EpisodeRow and cut EpisodeRow stay open on inside press.
    await page.goto(`/episodes/${heldEpisodeId}`);
    await expect(
      page.getByRole(UI.episodeDetailHeading(heldEpisode.title).role, {
        name: UI.episodeDetailHeading(heldEpisode.title).name,
      }),
    ).toBeVisible();

    const stepsRegion = page.getByRole(UI.episodeStepsSection.role, {
      name: UI.episodeStepsSection.name,
    });
    const outputRow = stepsRegion.getByTestId(TID.episodeOutputRow).first();
    const outputToggle = outputRow.getByTestId(TID.rowToggle);
    await outputToggle.click();
    await expect(outputToggle).toHaveAttribute('aria-expanded', 'true');
    await outputRow.getByTestId(TID.categoryText).click();
    await expect(outputToggle).toHaveAttribute('aria-expanded', 'true');

    const cutsRegion = page.getByRole(UI.episodeCutsSection.role, {
      name: UI.episodeCutsSection.name,
    });
    const cutRow = cutsRegion.getByTestId(TID.episodeCutRow).first();
    const cutToggle = cutRow.getByTestId(TID.rowToggle);
    await cutToggle.click();
    await expect(cutToggle).toHaveAttribute('aria-expanded', 'true');
    await cutRow.getByText(/evidence/i).click();
    await expect(cutToggle).toHaveAttribute('aria-expanded', 'true');

    // 5. ProductionSettingsPage: About production settings InfoTip stays open on inside press, closes outside.
    await page.goto('/settings');
    const settingsInfo = page.getByRole(UI.settingsInfoButton.role, {
      name: UI.settingsInfoButton.name,
    });
    await expect(settingsInfo).toBeVisible();
    await settingsInfo.click();
    const settingsPopover = page.getByTestId(TID.infoTipPopover);
    await expect(settingsPopover).toBeVisible();
    await settingsPopover.click();
    await expect(settingsPopover).toBeVisible();
    await page.getByRole(UI.settingsHeading.role, { name: UI.settingsHeading.name }).click();
    await expect(settingsPopover).toHaveCount(0);
  } finally {
    for (const ep of seed.series.episodes) {
      await request.post(`${apiUrl()}/episodes/${ep.id}/cancel`, { data: {} }).catch(() => null);
    }
    await setCap(request, originalCap);
  }
});
