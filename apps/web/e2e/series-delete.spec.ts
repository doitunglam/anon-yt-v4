import {
  apiUrl,
  createFinanceChannel,
  createSeries,
  expectStatus,
  openSeries,
  readChannelActivity,
  readSeries,
  toast,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 6 (specs/changes/series/test-plan.md §2): the owner deletes a series while it is idle and
 * again while a plan job is running.
 *
 * Both deletes are real: the second one cancels the live run, and the channel's activity returns to
 * idle — read back both from the channel page the delete navigates to and from the API.
 */
test('[REQ-series-001.S3] [REQ-series-018.S1] the owner deletes an approved series and a drafting series, and the channel returns to idle', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Deletions');

  // ---- 1. An approved series with three planned episodes is deleted while idle.
  const approved = await createSeries(request, channel.id, {
    title: 'Idle Delete',
    topic: 'Segment reporting',
    episodeCount: 3,
  });
  await page.goto(`/channels/${channel.id}/series`);
  await page.getByRole('link', { name: /Idle Delete/ }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series/${approved.id}$`));
  await page.getByRole('button', { name: 'Generate Plan' }).click();
  await expectStatus(page, 'Proposed');
  await page.getByRole('button', { name: 'Approve Plan' }).click();
  await expectStatus(page, 'Approved');
  expect((await readSeries(request, approved.id)).episodes).toHaveLength(3);

  await page.getByRole('button', { name: 'Delete series' }).click();
  await expect(toast(page, 'Series deleted')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}$`));

  // The series and its episodes are gone from the server, and the channel lists none.
  const gone = await request.get(`${apiUrl()}/series/${approved.id}`);
  expect(gone.status()).toBe(404);
  expect(await gone.json()).toMatchObject({ code: 'NOT_FOUND' });
  const listAfterIdle = (await (
    await request.get(`${apiUrl()}/channels/${channel.id}/series`)
  ).json()) as unknown[];
  expect(listAfterIdle).toEqual([]);

  // ---- 2. A second series is deleted while its plan job is running.
  const drafting = await createSeries(request, channel.id, {
    title: 'Drafting Delete',
    topic: 'Inventory turns',
    episodeCount: 3,
  });
  await openSeries(page, channel.id, drafting.id, 'Drafting Delete');
  await page.getByRole('button', { name: 'Generate Plan' }).click();
  await expectStatus(page, 'Drafting');
  const runningRunId = (await readSeries(request, drafting.id)).activeRunId;
  expect(runningRunId).not.toBeNull();

  await page.getByRole('button', { name: 'Delete series' }).click();
  await expect(toast(page, 'Series deleted')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}$`));

  // The list has no rows after the deletion.
  await page.goto(`/channels/${channel.id}/series`);
  await expect(page.getByText('No series yet', { exact: true })).toBeVisible();
  expect(await readChannelActivity(request, channel.id)).toEqual({
    producing: false,
    waitingCount: 0,
    activeItemsCount: 0,
  });

  // REQ-series-018.S1: the run the delete interrupted ended as `cancelled`, and the series is gone.
  const run = (await (await request.get(`${apiUrl()}/jobs/${runningRunId}`)).json()) as {
    status: string;
  };
  expect(run.status).toBe('cancelled');
  expect((await request.get(`${apiUrl()}/series/${drafting.id}`)).status()).toBe(404);

  // Navigating straight to a deleted series still reports the load failure.
  await page.goto(`/channels/${channel.id}/series/${drafting.id}`);
  await expect(page.getByRole('alert')).toHaveText('Could not load series.');
  expect((await request.get(`${apiUrl()}/series/${approved.id}`)).status()).toBe(404);
});
