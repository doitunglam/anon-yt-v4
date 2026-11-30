import {
  card,
  checklist,
  createFinanceChannel,
  createSeries,
  expectStatus,
  openSeries,
  plannedEpisodes,
  readSeries,
  recordPlanEventRequests,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2b (specs/changes/series/test-plan.md §2, step 6): a tab opened on an already-proposed
 * plan never saw the run's earlier events, so its first subscription replays them — ending with the
 * stored `awaiting_approval`. Approving from that tab must follow the run to completion instead of
 * freezing on the replayed pause.
 *
 * The run is the real worker's, driven to Proposed by the live tab; the second tab is a fresh page
 * in the same context that only ever loads the settled series.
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

  // Drive the run to Proposed on a tab that watched it happen.
  const started = liveTab.waitForResponse(
    (response) =>
      response.url().endsWith(`/series/${series.id}/plan`) &&
      response.request().method() === 'POST',
  );
  await openSeries(liveTab, channel.id, series.id, 'Replay Watch');
  await liveTab.getByRole('button', { name: 'Generate Plan' }).click();
  await started;
  await expectStatus(liveTab, 'Proposed');
  await liveTab.close();

  const proposed = await readSeries(request, series.id);
  expect(proposed.planStatus).toBe('proposed');
  expect(proposed.reviewRun!.passed).toBe(true);
  expect(proposed.episodes).toHaveLength(0);
  const proposedRunId = proposed.activeRunId;

  // A fresh tab: it has seen no event of this run, so its subscription starts with a replay.
  const freshTab = await context.newPage();
  const freshRequests = recordPlanEventRequests(freshTab);
  await openSeries(freshTab, channel.id, series.id, 'Replay Watch');
  await expectStatus(freshTab, 'Proposed');
  await expect(freshTab.getByRole('button', { name: 'Approve Plan' })).toBeVisible();

  await freshTab.getByRole('button', { name: 'Approve Plan' }).click();

  // The replayed `awaiting_approval` must not leave the page stuck: it follows the materialize step
  // and settles on Approved with the episodes, and it never navigated (no reload).
  await expectStatus(freshTab, 'Approved');
  await expect(plannedEpisodes(freshTab).locator('ol > li')).toHaveCount(3);
  await expect(freshTab.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(freshTab.getByRole('button', { name: 'Rework Plan' })).toBeVisible();

  const approved = await readSeries(request, series.id);
  expect(approved.planStatus).toBe('approved');
  expect(approved.activeRunId).toBe(proposedRunId);
  expect(approved.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);

  // The update came from this tab's own subscription, not from a page load.
  expect(freshRequests).toEqual([`/series/${series.id}/plan/events`]);
  await expect(card(freshTab, 'Planned Episodes')).toBeVisible();
  await expect(checklist(freshTab).getByRole('heading', { name: /Round \d+ — Passed/ })).toBeVisible();
});
