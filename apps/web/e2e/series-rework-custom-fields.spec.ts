import { UI } from '../src/shared/ui/lib/test-ids.js';
import {
  createFinanceChannel,
  createSeries,
  readSeries,
  saveSeriesFieldDefinitions,
  toast,
} from './support/series.js';
import {
  byId,
  editSeriesModal,
  episodeRows,
  expectSeriesStatus,
  generatePlan,
  openSeriesDetail,
  reworkModal,
  startRework,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 4 (specs/changes/series/test-plan.md §2): the owner saves a series-level custom field on
 * an approved series and then reworks that plan with notes.
 *
 * The channel starts with two `series` fields, one of which is then soft-removed, so the journey
 * proves at once that only the active definition is offered and that the saved value persists. The
 * rework is the real run: a new run drafts, pauses at Proposed, and the approval materializes the
 * revised episodes.
 */
test('[REQ-series-002.S1] [REQ-series-009.S1] the owner saves series custom fields and reworks an approved plan with notes', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Custom Fields');

  // Two series fields, then soft-remove the second: `target_audience` stays, `old_note` is gone.
  const withTwo = await saveSeriesFieldDefinitions(request, channel.id, [
    { label: 'Target audience', kind: 'text' },
    { label: 'Old note', kind: 'lines' },
  ]);
  expect(withTwo.map((definition) => definition.key).sort()).toEqual([
    'core-thesis',
    'key-tickers',
    'old-note',
    'target-audience-2',
  ]);
  const target = withTwo.find((definition) => definition.key === 'target-audience-2')!;
  const dropped = withTwo.find((definition) => definition.key === 'old-note')!;
  const afterRemoval = await saveSeriesFieldDefinitions(request, channel.id, [
    { key: target.key, label: 'Target audience', kind: 'text' },
  ]);
  expect(afterRemoval.map((definition) => definition.key).sort()).toEqual([
    'core-thesis',
    'key-tickers',
    'old-note',
    'target-audience-2',
  ]);
  expect(afterRemoval.filter((definition) => !definition.removed).map((d) => d.key)).toEqual([
    target.key,
  ]);
  expect(afterRemoval.find((definition) => definition.key === dropped.key)?.removed).toBe(true);

  // Approved series with three planned episodes, driven through the real worker.
  const series = await createSeries(request, channel.id, {
    title: 'Approved Rework',
    topic: 'Lease liabilities',
    episodeCount: 3,
  });
  await openSeriesDetail(page, channel.id, series.id, 'Approved Rework');
  await generatePlan(page, series.id);
  await expectSeriesStatus(page, 'Proposed');
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(episodeRows(page)).toHaveCount(3);
  const firstRun = await readSeries(request, series.id);
  const firstTitles = firstRun.episodes.map((episode) => episode.title);

  // ---- 1. Edit series offers the active field only, and the saved value persists.
  await byId(page, UI.editSeriesButton).click();
  let modal = editSeriesModal(page);
  await expect(byId(modal, UI.attributeValueInput('Target audience'))).toBeVisible();
  await expect(byId(modal, UI.attributeValueInput('Old note'))).toHaveCount(0);

  await byId(modal, UI.attributeValueInput('Target audience')).fill('Retail investors');
  await byId(modal, UI.saveSeriesChangesButton).click();
  await expect(toast(page, 'Series saved')).toBeVisible();
  await expect(modal.getByText('No changes')).toBeVisible();

  let stored = await readSeries(request, series.id);
  expect(stored.fieldDefinitions.map((definition) => definition.key)).toEqual([target.key]);
  expect(stored.fieldValues).toEqual({ [target.key]: 'Retail investors' });

  // The editor stays open clean (P2-R5); closing it and reloading proves the value is the server's.
  await page.keyboard.press('Escape');
  await expect(editSeriesModal(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Approved Rework' })).toBeVisible();
  await byId(page, UI.editSeriesButton).click();
  modal = editSeriesModal(page);
  await expect(byId(modal, UI.attributeValueInput('Target audience'))).toHaveValue(
    'Retail investors',
  );
  await page.keyboard.press('Escape');
  await expect(editSeriesModal(page)).toHaveCount(0);

  // ---- 2. Rework the approved plan with notes through its dialog: a new run drafts, pauses and
  //         re-materializes.
  const approvedRun = (await readSeries(request, series.id)).activeRunId;
  await startRework(page, 'Focus more on 2024 SEC filings');
  await expect(reworkModal(page)).toHaveCount(0);
  await expect(toast(page, 'Rework started')).toBeVisible();

  await expectSeriesStatus(page, 'Proposed');
  const reworked = await readSeries(request, series.id);
  expect(reworked.planStatus).toBe('proposed');
  expect(reworked.activeRunId).not.toBe(approvedRun);
  // The rework carried the owner's notes into the new draft.
  expect(reworked.plan!.premise).toContain('2024 SEC filings');
  expect(reworked.episodes).toHaveLength(3);

  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(episodeRows(page)).toHaveCount(3);

  stored = await readSeries(request, series.id);
  expect(stored.planStatus).toBe('approved');
  expect(stored.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);
  expect(stored.episodes.every((episode) => episode.status === 'planned')).toBe(true);
  expect(stored.episodes.every((episode) => episode.title.length > 0)).toBe(true);
  // A rework replaces the plan's episodes rather than stacking a second set of them.
  expect(stored.episodes).toHaveLength(firstTitles.length);

  // The custom field survived both runs untouched.
  expect(stored.fieldValues).toEqual({ [target.key]: 'Retail investors' });
});
