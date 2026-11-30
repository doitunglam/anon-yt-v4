import {
  card,
  checklist,
  createFinanceChannel,
  createSeries,
  dropLiveStream,
  expectStatus,
  holdSeriesRow,
  liveSteps,
  openSeries,
  plannedEpisodes,
  readSeries,
  recordPlanEventRequests,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2 (specs/changes/series/test-plan.md §2): the live-update journey. The owner generates a
 * plan and watches the real worker stream task steps; the connection drops mid-run and the page
 * reconnects after the last seq it saw without showing a step twice; then Approve takes the page
 * from Proposed through Drafting to Approved with the materialized episodes, without a reload. A
 * second, freshly opened tab proves the replayed `awaiting_approval` does not freeze the page.
 *
 * Every step transition is the server's: the plan run, the pause and the materialization are done
 * by the real worker against Postgres. The two things the journey controls are the row gate (which
 * keeps the run `drafting` long enough to drop the stream deterministically) and the drop itself.
 */
test('[REQ-series-005.S1] [REQ-series-015.S1] [REQ-series-015.S5] [REQ-series-008.S2] [REQ-series-014.S3] [REQ-series-015.S9] the owner watches a plan run live, reconnects after a dropped stream, and Approve reaches Approved without a reload', async ({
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

  await openSeries(page, channel.id, series.id, 'Live Watch');
  await expectStatus(page, 'None');

  // ---- 1. Generate Plan. The plan job's first committed write compares and sets the series row,
  // so holding that row keeps the run `drafting` until the stream has been dropped and the page has
  // reconnected: the reconnect then really does replay from `afterSeq`.
  const started = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/series/${series.id}/plan`) &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Generate Plan' }).click();
  await started;
  const gate = await holdSeriesRow(series.id);

  try {
    // ---- 2. Live steps render as the real worker runs the tasks.
    await expect(liveSteps(page).first()).toBeVisible();
    await expectStatus(page, 'Drafting');
    await expect(page.getByText('Planning in progress')).toBeVisible();
    // The page opens exactly one stream for the run, with no `afterSeq` yet.
    expect(streamRequests).toEqual([`/series/${series.id}/plan/events`]);
    await expect(liveSteps(page).filter({ hasText: 'series.plan.draft' })).toHaveCount(1);

    // ---- 3. Drop the stream mid-run, then let the page reconnect on its own.
    await dropLiveStream(page);
    await expect
      .poll(() => streamRequests.filter((path) => path.includes('afterSeq')).length, {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    const reconnect = streamRequests.find((path) => path.includes('afterSeq'))!;
    const seenSeq = Number.parseInt(/afterSeq=(\d+)/.exec(reconnect)![1]!, 10);
    expect(seenSeq).toBeGreaterThan(0);

    // The reconnecting banner only appears while a reconnect is actually pending; once the new
    // stream is open again the page is back to its live steps.
    await expect(page.getByText('Reconnecting to live updates…')).toHaveCount(0, {
      timeout: 30_000,
    });
  } finally {
    // ---- 4. Let the run finish: it pauses at the approval gate and the page settles to Proposed.
    await gate.release();
    await gate.end();
  }

  await expectStatus(page, 'Proposed');
  const proposed = await readSeries(request, series.id);
  expect(proposed).toMatchObject({
    planStatus: 'proposed',
    reviewRun: { passed: true },
  });
  expect(proposed.plan!.premise.length).toBeGreaterThan(0);
  expect(proposed.plan!.promise.length).toBeGreaterThan(0);
  expect(proposed.plan!.episodes).toHaveLength(3);
  // M1: the review run is this series' own and it passed. The card lists every round the worker
  // recorded (the deterministic planner fails round 1 and passes round 2), so the check is that the
  // rounds end on `Passed`, carry exactly this series' checks, and no other run's.
  expect(proposed.reviewRun!.passed).toBe(true);
  await expect(
    checklist(page).getByRole('heading', { name: /Round \d+ — Passed/ }),
  ).toHaveCount(1);
  const allChecks = proposed.reviewRun!.rounds.flatMap((round) => round.checks);
  await expect(checklist(page).locator('li')).toHaveCount(allChecks.length);
  await expect(checklist(page).getByText('Pass', { exact: true })).toHaveCount(
    allChecks.filter((check) => check.passed).length,
  );
  await expect(checklist(page).getByText('Fail', { exact: true })).toHaveCount(
    allChecks.filter((check) => !check.passed).length,
  );
  // No episodes exist until the owner approves.
  expect(proposed.episodes).toHaveLength(0);
  await expect(plannedEpisodes(page).getByText('No planned episodes yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rework Plan' })).toBeVisible();

  // The dropped-and-restored stream never showed a step twice.
  const steps = await liveSteps(page).allTextContents();
  expect(steps.length).toBe(new Set(steps).size);

  // ---- 5. Approve on the live-watched tab. Withhold the post-approve stream so the approving
  // state (Drafting, no episodes, no Approve Plan) is observable instead of instantaneous.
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

  await page.getByRole('button', { name: 'Approve Plan' }).click();
  await expectStatus(page, 'Drafting');
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(plannedEpisodes(page).getByText('No planned episodes yet.')).toBeVisible();

  // ---- 6. The stream resumes (`resumed`, the materialize step, `completed`) and the page follows
  // it to Approved with the three ordered planned episodes — no reload.
  releaseStream!();
  await expectStatus(page, 'Approved');
  await expect(page.getByRole('button', { name: 'Rework Plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate Plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

  const approved = await readSeries(request, series.id);
  expect(approved.planStatus).toBe('approved');
  expect(approved.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);
  expect(approved.episodes.every((episode) => episode.status === 'planned')).toBe(true);
  await expect(plannedEpisodes(page).locator('ol > li')).toHaveCount(3);
  await expect(plannedEpisodes(page).getByText('#1', { exact: true })).toBeVisible();
  await expect(plannedEpisodes(page).getByText('#3', { exact: true })).toBeVisible();

  // The post-approve subscription resumed after the last seq the page had seen (M9).
  const resumed = streamRequests.at(-1)!;
  expect(resumed).toContain('afterSeq=');

  // ---- 7. A second series, opened for the first time after it had already paused: the replayed
  // `awaiting_approval` must not freeze the page when the owner approves from this fresh tab.
  const second = await createSeries(request, channel.id, {
    title: 'Fresh Tab',
    topic: 'Cash-flow quality',
    episodeCount: 3,
  });
  const paused = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/series/${second.id}/plan`) &&
      response.request().method() === 'POST',
  );
  await openSeries(page, channel.id, second.id, 'Fresh Tab');
  await page.getByRole('button', { name: 'Generate Plan' }).click();
  await paused;
  await expectStatus(page, 'Proposed');

  // A new page in the same context: it never saw the run's earlier events.
  const freshTab = await page.context().newPage();
  const freshRequests = recordPlanEventRequests(freshTab);
  await openSeries(freshTab, channel.id, second.id, 'Fresh Tab');
  await expectStatus(freshTab, 'Proposed');
  await freshTab.getByRole('button', { name: 'Approve Plan' }).click();
  await expectStatus(freshTab, 'Approved');
  const freshSeries = await readSeries(request, second.id);
  expect(freshSeries.planStatus).toBe('approved');
  expect(freshSeries.episodes).toHaveLength(3);
  await expect(plannedEpisodes(freshTab).locator('ol > li')).toHaveCount(3);
  // The fresh tab's own subscription is what delivered the update: it opened a stream and the page
  // is on Approved without a reload (no navigation happened after the approve).
  expect(freshRequests.some((path) => path.includes('/plan/events'))).toBe(true);
  await freshTab.close();
});
