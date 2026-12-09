import { UI } from '../src/shared/ui/lib/test-ids.js';
import {
  apiUrl,
  createFinanceChannel,
  createSeries,
  readChannelActivity,
  readSeries,
} from './support/series.js';
import {
  byId,
  expectSeriesStatus,
  generatePlan,
  openSeriesDetail,
  toastWith,
} from './support/series-detail.js';
import { clearToasts } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 6 (REQ-series-001.S3, REQ-series-018.S1, REQ-series-ui-002.S3): the inline delete icon
 * confirms in place (Cancel sends nothing); Confirm delete removes an approved series and a drafting
 * one, cancels the running job, returns to the channel's Series list and leaves the channel idle.
 */
test('[REQ-series-001.S3] [REQ-series-018.S1] [REQ-series-ui-002.S3] [REQ-series-ui-010.S2] the owner deletes an approved series and a drafting series in place, and the channel returns to idle', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Deletions');
  const approved = await createSeries(request, channel.id, {
    title: 'Idle Delete',
    topic: 'Segment reporting',
    episodeCount: 3,
  });
  // Reached from the channel's Series list (RED-LIST navigation part).
  await page.goto(`/channels/${channel.id}/series`);
  await page.getByRole('link', { name: /Idle Delete/ }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series/${approved.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Idle Delete' })).toBeVisible();
  await generatePlan(page, approved.id);
  await expectSeriesStatus(page, 'Proposed');
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  expect((await readSeries(request, approved.id)).episodes).toHaveLength(3);

  const deletes: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'DELETE') deletes.push(req.url());
  });
  // A settled toast (`Plan started`, `Series deleted`) sits over the profile's action row for its
  // auto-close window; dismiss it instead of clicking an opaque notice.
  await clearToasts(page);
  await byId(page, UI.deleteSeriesButton).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await byId(page, UI.cancelDeleteButton).click();
  await expect(byId(page, UI.confirmDeleteButton)).toHaveCount(0);
  expect(deletes).toEqual([]);

  // A settled toast (`Plan started`, `Series deleted`) sits over the profile's action row for its
  // auto-close window; dismiss it instead of clicking an opaque notice.
  await clearToasts(page);
  await byId(page, UI.deleteSeriesButton).click();
  await byId(page, UI.confirmDeleteButton).click();
  await expect(toastWith(page, 'Series deleted')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series$`));
  expect(deletes).toHaveLength(1);
  expect((await request.get(`${apiUrl()}/series/${approved.id}`)).status()).toBe(404);

  const drafting = await createSeries(request, channel.id, {
    title: 'Drafting Delete',
    topic: 'Inventory turns',
    episodeCount: 3,
  });
  await openSeriesDetail(page, channel.id, drafting.id, 'Drafting Delete');
  await generatePlan(page, drafting.id);
  await expectSeriesStatus(page, 'Drafting');
  const runningRunId = (await readSeries(request, drafting.id)).activeRunId;
  expect(runningRunId).not.toBeNull();

  // A settled toast (`Plan started`, `Series deleted`) sits over the profile's action row for its
  // auto-close window; dismiss it instead of clicking an opaque notice.
  await clearToasts(page);
  await byId(page, UI.deleteSeriesButton).click();
  await byId(page, UI.confirmDeleteButton).click();
  await expect(toastWith(page, 'Series deleted')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series$`));
  // The list has no rows after the deletion.
  await expect(page.getByText('No series yet', { exact: true })).toBeVisible();
  expect(await readChannelActivity(request, channel.id)).toEqual({
    producing: false,
    waitingCount: 0,
    activeItemsCount: 0,
  });
  const run = (await (await request.get(`${apiUrl()}/jobs/${runningRunId}`)).json()) as {
    status: string;
  };
  expect(run.status).toBe('cancelled');

  // A deleted series' URL shows a specific not-found error, distinct from loading.
  await page.goto(`/channels/${channel.id}/series/${drafting.id}`);
  await expect(page.getByRole('alert')).toContainText('Series not found');
});
