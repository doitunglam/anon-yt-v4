import { UI } from '../src/shared/ui/lib/test-ids.js';
import {
  createFinanceChannel,
  createSeries,
  dropLiveStream,
  holdSeriesRow,
  readSeries,
  recordPlanEventRequests,
} from './support/series.js';
import {
  activity,
  byId,
  checklistRows,
  episodeRows,
  episodesSection,
  expectSeriesStatus,
  generatePlan,
  openSeriesDetail,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2 (specs/changes/series/test-plan.md §2): the owner generates a plan and watches the real
 * worker stream task steps in the activity zone; the connection drops mid-run and the page
 * reconnects after the last seq it saw without showing a step twice; then Approve takes the page
 * from Proposed through Drafting to Approved with the materialized episodes, without a reload.
 *
 * The row gate keeps the run `drafting` long enough to drop the stream deterministically; every
 * transition is the server's.
 */
test('[REQ-series-005.S1] [REQ-series-015.S1] [REQ-series-015.S5] [REQ-series-008.S2] [REQ-series-014.S3] [REQ-series-015.S9] [REQ-series-ui-003.S1] [REQ-series-ui-005.S1] [REQ-series-ui-005.S3] [REQ-series-ui-006.S3] the owner watches a plan run live, reconnects after a dropped stream, and Approve reaches Approved without a reload', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Live Plan');
  const series = await createSeries(request, channel.id, {
    title: 'Live Watch',
    topic: 'Annual 10-K red flags',
    episodeCount: 3,
  });
  const streamRequests = recordPlanEventRequests(page);

  await openSeriesDetail(page, channel.id, series.id, 'Live Watch');
  await expectSeriesStatus(page, 'No plan');
  await expect(activity(page)).toHaveCount(0);

  await generatePlan(page, series.id);
  const gate = await holdSeriesRow(series.id);
  try {
    await expectSeriesStatus(page, 'Drafting');
    await expect(activity(page).getByText('series.plan.draft', { exact: true })).toHaveCount(1);
    expect(streamRequests).toEqual([`/series/${series.id}/plan/events`]);

    await dropLiveStream(page);
    await expect
      .poll(() => streamRequests.filter((path) => path.includes('afterSeq')).length, {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    const reconnect = streamRequests.find((path) => path.includes('afterSeq'))!;
    expect(Number.parseInt(/afterSeq=(\d+)/.exec(reconnect)![1]!, 10)).toBeGreaterThan(0);
    await expect(activity(page).getByText('Reconnecting to live updates…')).toHaveCount(0, {
      timeout: 30_000,
    });
    // Still drafting after the reconnect: the event the stream replayed was dropped by its seq, so
    // no step the page already showed appears a second time (M10, N3).
    await expect(activity(page).getByText('series.plan.draft', { exact: true })).toHaveCount(1);
  } finally {
    await gate.release();
    await gate.end();
  }

  await expectSeriesStatus(page, 'Proposed');
  const proposed = await readSeries(request, series.id);
  expect(proposed).toMatchObject({ planStatus: 'proposed', reviewRun: { passed: true } });
  await expect(checklistRows(page)).toHaveCount(proposed.reviewRun!.rounds.at(-1)!.checks.length);
  await expect(episodeRows(page)).toHaveCount(0);
  await expect(byId(page, UI.approvePlanButton)).toBeVisible();
  // The steps are the live view of a drafting run: once the plan waits for the owner the zone shows
  // its sentence and `Review plan`, never a relay of the run's step events (M1).
  await expect(activity(page).getByText('The plan is ready to review.')).toHaveCount(1);
  await expect(activity(page).getByText(/^series\.plan\./)).toHaveCount(0);

  // Approve: hold the resumed stream so the not-yet-materialized state is observable.
  let releaseStream: (() => void) | null = null;
  let withheld = false;
  await page.route('**/plan/events*', async (route) => {
    if (!withheld) {
      withheld = true;
      await new Promise<void>((resolve) => {
        releaseStream = resolve;
      });
    }
    await route.continue();
  });

  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Drafting');
  await expect(byId(page, UI.approvePlanButton)).toHaveCount(0);
  await expect(episodesSection(page).getByText('No planned episodes yet')).toBeVisible();

  releaseStream!();
  await expectSeriesStatus(page, 'Approved');
  await expect(activity(page)).toHaveCount(0);
  await expect(byId(page, UI.reworkPlanButton)).toBeVisible();
  for (const id of [UI.approvePlanButton, UI.generatePlanButton, UI.retryPlanButton]) {
    await expect(byId(page, id)).toHaveCount(0);
  }
  const approved = await readSeries(request, series.id);
  expect(approved.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);
  await expect(episodeRows(page)).toHaveCount(3);
  await expect(episodeRows(page).nth(0)).toContainText('#1');
  await expect(episodeRows(page).nth(2)).toContainText('#3');
  expect(streamRequests.at(-1)!).toContain('afterSeq=');
});
