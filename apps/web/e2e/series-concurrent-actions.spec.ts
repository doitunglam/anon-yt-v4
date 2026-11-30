import {
  createFinanceChannel,
  createSeries,
  expectStatus,
  holdSeriesRow,
  liveSteps,
  openSeries,
  plannedEpisodes,
  readSeries,
  toast,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 5 (specs/changes/series/test-plan.md §2): the concurrent journey. Rework supersedes a run
 * that is still drafting, and then two tabs race an Approve — the stale one must lose with a
 * CONFLICT and re-read the server instead of staying on its stale Proposed state.
 *
 * The series row gate keeps the first run `drafting` while the owner submits the rework, so the
 * supersede is the production path (cancel the running run, start a new one) rather than a race the
 * test wins by luck.
 */
test('[REQ-series-009.S3] [REQ-series-015.S6] [REQ-series-015.S16] rework supersedes a drafting run, and a stale tab that Approves fails with CONFLICT and re-reads the server', async ({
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

  await openSeries(tabA, channel.id, series.id, 'Two Tabs');
  await expectStatus(tabA, 'None');

  // ---- 1. Start a plan run and hold it in `drafting`.
  const started = tabA.waitForResponse(
    (response) =>
      response.url().endsWith(`/series/${series.id}/plan`) &&
      response.request().method() === 'POST',
  );
  await tabA.getByRole('button', { name: 'Generate Plan' }).click();
  await started;
  let gate: Awaited<ReturnType<typeof holdSeriesRow>> | null = await holdSeriesRow(series.id);
  let firstRunId: string | null;
  try {
    await expectStatus(tabA, 'Drafting');
    await expect(tabA.getByText('Planning in progress')).toBeVisible();
    // M5: Rework is offered while the run is drafting. It stays disabled until the owner has typed
    // notes, so filling them is what enables it.
    await expect(tabA.getByLabel('Rework notes')).toBeVisible();
    await expect(tabA.getByRole('button', { name: 'Rework Plan' })).toBeDisabled();
    await tabA.getByLabel('Rework notes').fill('Pivot to cash-flow quality');
    await expect(tabA.getByRole('button', { name: 'Rework Plan' })).toBeEnabled();
    firstRunId = (await readSeries(request, series.id)).activeRunId;
    expect(firstRunId).not.toBeNull();
    await expect(liveSteps(tabA).first()).toBeVisible();

    // ---- 2. Rework while drafting. The call supersedes run_1 and starts a new run. The rework
    // takes the same row lock the gate holds, so the request is in flight while the series is still
    // drafting; releasing the gate lets it supersede run_1.
    const reworkResponse = tabA.waitForResponse(
      (response) =>
        response.url().endsWith(`/series/${series.id}/plan/rework`) &&
        response.request().method() === 'POST',
    );
    await tabA.getByRole('button', { name: 'Rework Plan' }).click();
    await gate.release();
    const response = await reworkResponse;
    expect(response.status()).toBe(200);
    await gate.end();
    gate = null;
    await expect(toast(tabA, 'Rework started')).toBeVisible();

    const reworked = await readSeries(request, series.id);
    expect(reworked.planStatus).toBe('drafting');
    expect(reworked.activeRunId).not.toBe(firstRunId);
  } finally {
    if (gate) {
      await gate.release().catch(() => undefined);
      await gate.end();
    }
  }

  // The superseded run ended with a cancelled event, and the rework run settles to Proposed.
  await expectStatus(tabA, 'Proposed');
  const proposed = await readSeries(request, series.id);
  expect(proposed.planStatus).toBe('proposed');
  expect(proposed.activeRunId).not.toBe(firstRunId);
  expect(proposed.plan!.premise).toContain('cash-flow quality');
  await expect(tabA.getByRole('button', { name: 'Approve Plan' })).toBeVisible();

  // ---- 3. tabB opens the same series and shows the same Proposed state.
  const tabB = await context.newPage();
  await openSeries(tabB, channel.id, series.id, 'Two Tabs');
  await expectStatus(tabB, 'Proposed');
  await expect(tabB.getByLabel('Rework notes')).toBeVisible();

  // tabA approves first; tabB is now stale but still shows Proposed and its Approve button.
  await tabA.getByRole('button', { name: 'Approve Plan' }).click();
  await expectStatus(tabA, 'Approved');
  const approved = await readSeries(request, series.id);
  expect(approved.planStatus).toBe('approved');
  expect(approved.episodes).toHaveLength(3);

  await expectStatus(tabB, 'Proposed');
  await expect(tabB.getByRole('button', { name: 'Approve Plan' })).toBeVisible();

  // ---- 4. tabB's stale Approve fails with CONFLICT, shows the error and re-reads the server.
  await tabB.getByRole('button', { name: 'Approve Plan' }).click();
  await expect(toast(tabB, /Could not approve plan:/)).toBeVisible();

  // The page follows the server's current state instead of staying on stale Proposed.
  await expectStatus(tabB, 'Approved');
  await expect(tabB.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(plannedEpisodes(tabB).locator('ol > li')).toHaveCount(3);

  // Nothing was double-applied: still one approved plan with three planned episodes.
  const afterRace = await readSeries(request, series.id);
  expect(afterRace.planStatus).toBe('approved');
  expect(afterRace.episodes).toHaveLength(3);
  expect(afterRace.activeRunId).toBe(approved.activeRunId);

  await tabB.close();
});
