import {
  card,
  checklist,
  createFinanceChannel,
  createSeries,
  expectStatus,
  openSeries,
  plannedEpisodes,
  readSeries,
  saveSeriesFieldDefinitions,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2c (specs/changes/series/test-plan.md §2, step 4): the proposed plan's detail page shows
 * this series' plan and only this series' checklist.
 *
 * A second series is driven to Proposed in the same channel, so "only its own checklist" is proved
 * by value: the page shows the criteria the server stored for this series, and none of the other
 * series' plan is anywhere on the page.
 */
test('[REQ-series-014.S1] a proposed series shows its premise, promise, its own passing checklist and the Approve and Rework controls', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Proposed Detail');
  const fields = await saveSeriesFieldDefinitions(request, channel.id, [
    { label: 'Target audience', kind: 'text' },
  ]);
  // Both series pause on the same channel, so the page can only show this series' own review run.
  const other = await createSeries(request, channel.id, {
    title: 'Neighbour Plan',
    topic: 'Other topic',
    episodeCount: 3,
  });
  const subject = await createSeries(request, channel.id, {
    title: 'Shown Plan',
    topic: 'Pension liabilities',
    episodeCount: 3,
  });

  for (const series of [other, subject]) {
    const started = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/series/${series.id}/plan`) &&
        response.request().method() === 'POST',
    );
    await openSeries(page, channel.id, series.id, series.title);
    await page.getByRole('button', { name: 'Generate Plan' }).click();
    await started;
    await expectStatus(page, 'Proposed');
  }

  const stored = await readSeries(request, subject.id);
  const neighbour = await readSeries(request, other.id);
  expect(stored.planStatus).toBe('proposed');
  expect(stored.reviewRun!.passed).toBe(true);
  expect(stored.plan!.episodes).toHaveLength(3);
  expect(neighbour.plan!.premise).not.toBe(stored.plan!.premise);

  // ---- The page shows this series' premise and viewer promise.
  await openSeries(page, channel.id, subject.id, 'Shown Plan');
  await expectStatus(page, 'Proposed');
  await expect(card(page, 'Series Plan').getByText(stored.plan!.premise, { exact: true })).toBeVisible();
  await expect(card(page, 'Series Plan').getByText(stored.plan!.promise, { exact: true })).toBeVisible();
  // ...and never the other series' plan.
  await expect(page.getByText(neighbour.plan!.premise, { exact: true })).toHaveCount(0);

  // ---- The checklist is this series' own: every criterion it stored appears, once per round, and
  // the Pass/Fail badges match the stored checks exactly.
  const allChecks = stored.reviewRun!.rounds.flatMap((round) => round.checks);
  await expect(checklist(page).locator('li')).toHaveCount(allChecks.length);
  for (const criterion of new Set(allChecks.map((check) => check.criterion))) {
    await expect(checklist(page).getByText(criterion, { exact: true })).toHaveCount(
      allChecks.filter((check) => check.criterion === criterion).length,
    );
  }
  await expect(checklist(page).getByText('Pass', { exact: true })).toHaveCount(
    allChecks.filter((check) => check.passed).length,
  );
  // The last round passed, which is what makes the plan approvable.
  await expect(checklist(page).getByRole('heading', { name: /Round \d+ — Passed/ })).toHaveCount(1);

  // ---- The series' custom fields are offered alongside the Approve and Rework controls.
  expect(fields.filter((definition) => !definition.removed)).toHaveLength(1);
  await expect(card(page, 'Series Custom Fields').getByLabel('Target audience')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Rework Plan' })).toBeVisible();
  // Nothing is planned until the owner approves.
  await expect(plannedEpisodes(page).getByText('No planned episodes yet.')).toBeVisible();
});
