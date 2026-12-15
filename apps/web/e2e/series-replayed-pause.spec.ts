import { UI } from '../src/shared/ui/lib/test-ids.js';
import {
  createFinanceChannel,
  createSeries,
  readSeries,
  recordPlanEventRequests,
} from './support/series.js';
import {
  byId,
  checklistRows,
  episodeRows,
  expectSeriesStatus,
  generatePlan,
  openSeriesDetail,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2b (REQ-series-015.S10): a tab opened on an already-proposed plan has seen no event of the
 * run; after Approve its subscription replays the pre-approve `awaiting_approval`, which must not
 * freeze the page: it follows the resumed run to Approved without a reload.
 */
test('[REQ-series-015.S10] a tab opened on a proposed plan follows the replayed awaiting_approval to Approved after Approve, without a reload', async ({
  context,
  page: liveTab,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Replayed Pause');
  const series = await createSeries(request, channel.id, {
    title: 'Replay Watch',
    topic: 'Deferred revenue',
    episodeCount: 3,
  });

  await openSeriesDetail(liveTab, channel.id, series.id, 'Replay Watch');
  await generatePlan(liveTab, series.id);
  await expectSeriesStatus(liveTab, 'Proposed');
  await liveTab.close();

  const proposed = await readSeries(request, series.id);
  expect(proposed.planStatus).toBe('proposed');
  expect(proposed.reviewRun!.passed).toBe(true);
  expect(proposed.episodes).toHaveLength(0);
  const proposedRunId = proposed.activeRunId;

  const freshTab = await context.newPage();
  const freshRequests = recordPlanEventRequests(freshTab);
  await openSeriesDetail(freshTab, channel.id, series.id, 'Replay Watch');
  await expectSeriesStatus(freshTab, 'Proposed');
  await byId(freshTab, UI.approvePlanButton).click();

  await expectSeriesStatus(freshTab, 'Approved');
  await expect(episodeRows(freshTab)).toHaveCount(3);
  await expect(byId(freshTab, UI.approvePlanButton)).toHaveCount(0);
  await expect(byId(freshTab, UI.reworkPlanButton)).toBeVisible();

  const approved = await readSeries(request, series.id);
  expect(approved.planStatus).toBe('approved');
  expect(approved.activeRunId).toBe(proposedRunId);
  expect(approved.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);
  expect(freshRequests).toEqual([`/series/${series.id}/plan/events`]);
  await expect(checklistRows(freshTab)).toHaveCount(
    approved.reviewRun!.rounds.at(-1)!.checks.length,
  );
});
