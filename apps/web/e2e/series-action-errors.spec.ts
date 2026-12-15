import { UI } from '../src/shared/ui/lib/test-ids.js';
import { createFinanceChannel, createSeries } from './support/series.js';
import {
  activity,
  byId,
  expectSeriesStatus,
  openSeriesDetail,
  toastWith,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey: a Series action is refused while the server has already moved the series (`REQ-series-015`
 * M13, N8; `REQ-series-015.S16`).
 *
 * The failure is the one the scenario names, produced at the HTTP boundary: the browser's action
 * request is answered with the refusal the API returns when the plan job cannot be queued, and the
 * series read that follows is answered with the state that refusal left behind. So the page has to
 * re-read the series and show the server's `Failed` state — the exact task, error and recovery —
 * instead of staying on the state it held before the click (P2-R8: cases A and D are the browser
 * layer; cases B and C stay proved by the unit tests).
 */

const QUEUE_FAILED = 'Could not queue the job: redis down';

const refusedBody = (message: string): string =>
  JSON.stringify({ code: 'INTERNAL_SERVER_ERROR', status: 500, message });

test('[REQ-series-015.S16] case A: a refused Generate plan re-reads the series and shows Failed with its task, error and Retry', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Action Error A');
  const series = await createSeries(request, channel.id, {
    title: 'Refused Start',
    topic: 'Working capital',
    episodeCount: 3,
  });

  // The queue refusal the server answers a start with once Redis is gone, and the failed state that
  // leaves behind. Nothing is written into the real database: both answers are the boundary under test.
  let attempted = false;
  await page.route(`**/series/${series.id}/plan`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    attempted = true;
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: refusedBody('redis down'),
    });
  });
  await page.route(
    (url) => url.pathname.endsWith(`/series/${series.id}`),
    async (route) => {
      const request = route.request();
      const isApiRead =
        request.method() === 'GET' && ['fetch', 'xhr'].includes(request.resourceType());
      if (!isApiRead) return route.fallback();
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: attempted
          ? {
              ...body,
              planStatus: 'failed',
              activeRunId: 'run_refused',
              failedTask: 'series.plan.draft',
              failedError: QUEUE_FAILED,
              reviewRun: null,
            }
          : body,
      });
    },
  );

  await openSeriesDetail(page, channel.id, series.id, series.title);
  await expectSeriesStatus(page, 'No plan');
  await byId(page, UI.generatePlanButton).click();

  // The page asked again after the refusal and shows the server's own failure, never `No plan`.
  await expectSeriesStatus(page, 'Failed');
  const zone = activity(page);
  await expect(zone.getByText('series.plan.draft', { exact: true })).toBeVisible();
  await expect(zone.getByText(QUEUE_FAILED, { exact: true })).toBeVisible();
  await expect(byId(zone, UI.retryPlanButton)).toBeVisible();
  await expect(toastWith(page, /Could not start plan: redis down/)).toBeVisible();
});

test('[REQ-series-015.S16] case D: an action error whose re-read fails reports the failed refresh separately', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Action Error D');
  const series = await createSeries(request, channel.id, {
    title: 'Lost Refresh',
    topic: 'Working capital',
    episodeCount: 3,
  });

  let attempted = false;
  await page.route(`**/series/${series.id}/plan`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    attempted = true;
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: refusedBody('redis down'),
    });
  });
  await page.route(
    (url) => url.pathname.endsWith(`/series/${series.id}`),
    async (route) => {
      const request = route.request();
      const isApiRead =
        request.method() === 'GET' && ['fetch', 'xhr'].includes(request.resourceType());
      if (!isApiRead) return route.fallback();
      // The first read is the real one; the re-read after the refusal never answers.
      if (!attempted) return route.continue();
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: refusedBody('Network down'),
      });
    },
  );

  await openSeriesDetail(page, channel.id, series.id, series.title);
  await expectSeriesStatus(page, 'No plan');
  await byId(page, UI.generatePlanButton).click();

  // Two facts, two messages: the action was refused, and the follow-up read could not confirm it.
  await expect(toastWith(page, /Could not start plan: redis down/)).toBeVisible();
  await expect(toastWith(page, /Refresh failed: Network down/)).toBeVisible();
  // A read it could not make is never invented into a failure the page shows.
  await expectSeriesStatus(page, 'No plan');
  await expect(activity(page)).toHaveCount(0);
});
