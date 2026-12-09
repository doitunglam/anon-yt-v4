import { UI } from '../src/shared/ui/lib/test-ids.js';
import {
  apiUrl,
  createFinanceChannel,
  createSeries,
  holdSeriesRow,
  readSeries,
} from './support/series.js';
import {
  activity,
  byId,
  episodeRows,
  expectSeriesStatus,
  generatePlan,
  openSeriesDetail,
  reworkModal,
  toastWith,
} from './support/series-detail.js';
import { holdPlanQueue } from './support/queue.js';
import { clearToasts } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 3 (REQ-series-009.S3, REQ-series-015.S6/S16): Rework plan supersedes a drafting run (the
 * dialog closes, the page toast reads `Rework started` and the page follows the new run); then a
 * stale second tab that Approves after the first tab already did gets CONFLICT, re-reads the series
 * and shows the server's Approved state.
 */
test('[REQ-series-009.S3] [REQ-series-015.S6] [REQ-series-015.S16] [REQ-series-ui-006.S2] rework supersedes a drafting run, and a stale tab that Approves fails with CONFLICT and re-reads the server', async ({
  context,
  page: tabA,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Concurrent');
  const series = await createSeries(request, channel.id, {
    title: 'Two Tabs',
    topic: 'Working capital',
    episodeCount: 3,
  });

  await openSeriesDetail(tabA, channel.id, series.id, 'Two Tabs');
  await generatePlan(tabA, series.id);
  let gate: Awaited<ReturnType<typeof holdSeriesRow>> | null = await holdSeriesRow(series.id);
  let queue: Awaited<ReturnType<typeof holdPlanQueue>> | null = null;
  let firstRunId: string | null;
  try {
    await expectSeriesStatus(tabA, 'Drafting');
    await expect(activity(tabA)).toBeVisible();
    firstRunId = (await readSeries(request, series.id)).activeRunId;
    expect(firstRunId).not.toBeNull();
    queue = await holdPlanQueue();

    // The `Plan started` toast covers the profile's action row until it closes itself; dismiss it
    // rather than clicking an opaque notice.
    await clearToasts(tabA);
    await byId(tabA, UI.reworkPlanButton).first().click();
    const modal = reworkModal(tabA);
    await expect(byId(modal, UI.startReworkButton)).toBeVisible();
    await byId(modal, UI.reworkNotesInput).fill('Pivot to cash-flow quality');
    const reworkResponse = tabA.waitForResponse(
      (response) =>
        response.url().endsWith(`/series/${series.id}/plan/rework`) &&
        response.request().method() === 'POST',
    );
    await byId(modal, UI.startReworkButton).click();
    await gate.release();
    expect((await reworkResponse).status()).toBe(200);
    await gate.end();
    gate = null;
    await expect(reworkModal(tabA)).toHaveCount(0);
    await expect(toastWith(tabA, 'Rework started')).toBeVisible();

    const reworked = await readSeries(request, series.id);
    expect(reworked.planStatus).toBe('drafting');
    expect(reworked.activeRunId).not.toBe(firstRunId);
    const superseded = (await (await request.get(`${apiUrl()}/jobs/${firstRunId}`)).json()) as {
      status: string;
    };
    expect(superseded.status).toBe('cancelled');
  } finally {
    if (queue) await queue.release();
    if (gate) {
      await gate.release().catch(() => undefined);
      await gate.end();
    }
  }

  await expectSeriesStatus(tabA, 'Proposed');
  const proposed = await readSeries(request, series.id);
  expect(proposed.plan!.premise).toContain('cash-flow quality');

  const tabB = await context.newPage();
  await openSeriesDetail(tabB, channel.id, series.id, 'Two Tabs');
  await expectSeriesStatus(tabB, 'Proposed');

  await byId(tabA, UI.approvePlanButton).click();
  await expectSeriesStatus(tabA, 'Approved');
  const approved = await readSeries(request, series.id);
  expect(approved.episodes).toHaveLength(3);

  // Tab B is stale: its Approve is refused, and it re-reads instead of staying on Proposed.
  await expectSeriesStatus(tabB, 'Proposed');
  await byId(tabB, UI.approvePlanButton).click();
  await expect(toastWith(tabB, /Could not approve plan:/)).toBeVisible();
  await expectSeriesStatus(tabB, 'Approved');
  await expect(byId(tabB, UI.approvePlanButton)).toHaveCount(0);
  await expect(episodeRows(tabB)).toHaveCount(3);

  const afterRace = await readSeries(request, series.id);
  expect(afterRace.planStatus).toBe('approved');
  expect(afterRace.activeRunId).toBe(approved.activeRunId);
  await tabB.close();
});
