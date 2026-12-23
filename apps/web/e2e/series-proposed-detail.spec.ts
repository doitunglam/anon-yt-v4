import { UI } from '../src/shared/ui/lib/test-ids.js';
import {
  createFinanceChannel,
  createSeries,
  readSeries,
  saveSeriesFieldDefinitions,
} from './support/series.js';
import {
  byId,
  checklistRows,
  episodeRows,
  episodesSection,
  expectSeriesStatus,
  generatePlan,
  ideaRows,
  openSeriesDetail,
  planSection,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2c (specs/changes/series/test-plan.md §2, step 4): the proposed plan's detail page shows
 * this series' plan, its proposed slate and only this series' latest checklist round.
 *
 * A second series is driven to Proposed in the same channel, so "only its own checklist" is proved
 * by value: the page shows the criteria the server stored for this series, and none of the other
 * series' plan is anywhere on the page.
 */
test('[REQ-series-014.S1] [REQ-series-ui-006.S1] [REQ-series-ui-007.S1] a proposed series shows its premise, promise, slate, its own latest checklist and the Approve and Rework controls', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Proposed Detail');
  await saveSeriesFieldDefinitions(request, channel.id, [
    { label: 'Target audience', kind: 'text' },
  ]);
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
    await openSeriesDetail(page, channel.id, series.id, series.title);
    await generatePlan(page, series.id);
    await expectSeriesStatus(page, 'Proposed');
  }

  const stored = await readSeries(request, subject.id);
  const neighbour = await readSeries(request, other.id);
  expect(stored.planStatus).toBe('proposed');
  expect(stored.reviewRun!.passed).toBe(true);
  expect(neighbour.plan!.premise).not.toBe(stored.plan!.premise);

  await openSeriesDetail(page, channel.id, subject.id, 'Shown Plan');
  await expectSeriesStatus(page, 'Proposed');
  await expect(planSection(page).getByText(stored.plan!.premise, { exact: true })).toBeVisible();
  await expect(planSection(page).getByText(stored.plan!.promise, { exact: true })).toBeVisible();
  await expect(page.getByText(neighbour.plan!.premise, { exact: true })).toHaveCount(0);

  // The proposed slate lists the plan's ideas in order before approval.
  await expect(ideaRows(page)).toHaveCount(stored.plan!.episodes.length);

  // The checklist is this series' latest round only, row for row.
  const latest = stored.reviewRun!.rounds.at(-1)!.checks;
  await expect(checklistRows(page)).toHaveCount(latest.length);
  for (const [index, check] of latest.entries()) {
    await expect(checklistRows(page).nth(index)).toContainText(check.criterion);
  }

  await expect(byId(page, UI.approvePlanButton)).toBeEnabled();
  await expect(byId(page, UI.reworkPlanButton)).toBeVisible();
  // Nothing is planned until the owner approves.
  await expect(episodesSection(page).getByText('No planned episodes yet')).toBeVisible();
  await expect(episodeRows(page)).toHaveCount(0);
  expect(stored.episodes).toHaveLength(0);
});
