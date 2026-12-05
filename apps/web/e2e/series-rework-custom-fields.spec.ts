import {
  card,
  createFinanceChannel,
  createSeries,
  expectStatus,
  openSeries,
  plannedEpisodes,
  readSeries,
  saveSeriesFieldDefinitions,
  toast,
} from './support/series.js';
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
  await openSeries(page, channel.id, series.id, 'Approved Rework');
  await page.getByRole('button', { name: 'Generate Plan' }).click();
  await expectStatus(page, 'Proposed');
  await page.getByRole('button', { name: 'Approve Plan' }).click();
  await expectStatus(page, 'Approved');
  await expect(plannedEpisodes(page).locator('ol > li')).toHaveCount(3);
  const firstRun = await readSeries(request, series.id);
  const firstTitles = firstRun.episodes.map((episode) => episode.title);

  // ---- 1. The custom-field card offers the active field only, and the saved value persists.
  const fieldsCard = card(page, 'Series Custom Fields');
  await expect(fieldsCard.getByLabel('Target audience')).toBeVisible();
  await expect(fieldsCard.getByLabel('Old note')).toHaveCount(0);

  await fieldsCard.getByLabel('Target audience').fill('Retail investors');
  await fieldsCard.getByRole('button', { name: 'Save custom fields' }).click();
  await expect(toast(page, 'Series custom fields saved')).toBeVisible();

  let stored = await readSeries(request, series.id);
  expect(stored.fieldDefinitions.map((definition) => definition.key)).toEqual([target.key]);
  expect(stored.fieldValues).toEqual({ [target.key]: 'Retail investors' });

  await page.reload();
  await expect(page.getByLabel('Target audience')).toHaveValue('Retail investors');

  // ---- 2. Rework the approved plan with notes: a new run drafts, pauses and re-materializes.
  const approvedRun = (await readSeries(request, series.id)).activeRunId;
  await page.getByLabel('Rework notes').fill('Focus more on 2024 SEC filings');
  await page.getByRole('button', { name: 'Rework Plan' }).click();
  await expect(toast(page, 'Rework started'));

  await expectStatus(page, 'Proposed');
  const reworked = await readSeries(request, series.id);
  expect(reworked.planStatus).toBe('proposed');
  expect(reworked.activeRunId).not.toBe(approvedRun);
  // The rework carried the owner's notes into the new draft.
  expect(reworked.plan!.premise).toContain('2024 SEC filings');
  expect(reworked.episodes).toHaveLength(3);

  await page.getByRole('button', { name: 'Approve Plan' }).click();
  await expectStatus(page, 'Approved');
  await expect(plannedEpisodes(page).locator('ol > li')).toHaveCount(3);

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
