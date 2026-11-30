import {
  apiUrl,
  card,
  checklist,
  createCustomChannel,
  createFinanceChannel,
  createSeries,
  expectStatus,
  openSeries,
  plannedEpisodes,
  readSeries,
  recordPlanEventRequests,
  toast,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 1 (specs/changes/series/test-plan.md §2): the owner creates a series from a channel's
 * Series section, edits its metadata, and sees the generate-plan readiness gate on a channel whose
 * output plan is refused.
 *
 * Runs against the real API, worker and web on the isolation slot, so the create and the edit go
 * through Postgres — no server state transition is mocked.
 */
test('[REQ-series-013.S1] [REQ-series-001.S1] [REQ-series-014.S4] owner creates a series from the channel page, edits it, and an invalid channel plan blocks Generate Plan', async ({
  page,
  request,
}) => {
  const finance = await createFinanceChannel(request, 'Series Journeys');
  const empty = await createCustomChannel(request, 'Empty Outputs');
  // Recorded from the first navigation: a series with no plan must never open a stream.
  const streamRequests = recordPlanEventRequests(page);

  // ---- 1. Create from the channel page: a pending toast at once, then success and the new row.
  await page.goto(`/channels/${finance.id}`);
  await expect(page.getByRole('heading', { name: 'Series', level: 2 })).toBeVisible();
  await expect(
    page.getByText('No series yet. Create one below to start planning episodes.'),
  ).toBeVisible();

  await page.locator('#new-series-title').fill('SEC Deep Dives');
  await page.locator('#new-series-topic').fill('Annual 10-K red flags');
  await page.locator('#new-series-episode-count').fill('4');
  await page.getByRole('button', { name: 'Create series' }).click();

  // The pending toast is the owner's immediate feedback; it settles into the success text.
  await expect(toast(page, 'Series created')).toBeVisible();

  const list = page.locator('section[aria-labelledby="channel-series-heading"]');
  await expect(list.getByRole('button', { name: 'SEC Deep Dives' })).toBeVisible();
  await expect(list.locator('.badge').filter({ hasText: 'None' })).toBeVisible();
  await expect(list.getByText('0 / 4 planned')).toBeVisible();
  await expect(
    page.getByText('No series yet. Create one below to start planning episodes.'),
  ).toHaveCount(0);

  // The same create read back over HTTP: a `none` series with no episodes and the count the owner
  // typed (not the default).
  const listed = (await (
    await request.get(`${apiUrl()}/channels/${finance.id}/series`)
  ).json()) as Array<{
    id: string;
    title: string;
    planStatus: string;
    episodeCount: number;
    plannedEpisodeCount: number;
  }>;
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({
    title: 'SEC Deep Dives',
    planStatus: 'none',
    episodeCount: 4,
    plannedEpisodeCount: 0,
  });
  const seriesId = listed[0]!.id;

  // ---- 2. The detail page of a series with no plan offers Generate Plan, Edit and Delete only.
  await list.getByRole('button', { name: 'SEC Deep Dives' }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${finance.id}/series/${seriesId}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'SEC Deep Dives' })).toBeVisible();
  await expectStatus(page, 'None');
  await expect(page.getByRole('button', { name: 'Generate Plan' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Edit' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Delete series' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rework Plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);

  // ---- 3. Edit the metadata: the header and the target follow, and survive a reload.
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.locator('#edit-series-title').fill('SEC Filing Traps');
  await page.locator('#edit-series-count').fill('3');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Series updated')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'SEC Filing Traps' })).toBeVisible();
  await expect(page.getByText('Target: 3 episodes')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'SEC Filing Traps' })).toBeVisible();
  await expect(page.getByText('Target: 3 episodes')).toBeVisible();
  expect(await readSeries(request, seriesId)).toMatchObject({
    title: 'SEC Filing Traps',
    episodeCount: 3,
  });

  // ---- 4. A series on the channel whose plan is refused: Generate Plan is disabled and the
  //         refusal is shown.
  const blocked = await createSeries(request, empty.id, {
    title: 'No Outputs Series',
    topic: 'Cannot plan yet',
    episodeCount: 3,
  });
  await openSeries(page, empty.id, blocked.id, 'No Outputs Series');
  await expectStatus(page, 'None');
  await expect(
    card(page, 'Series Plan').getByText('Channel output plan is not ready: No outputs'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate Plan' })).toBeDisabled();
  await expect(checklist(page)).toBeVisible();
  await expect(plannedEpisodes(page).getByText('No planned episodes yet.')).toBeVisible();

  // Neither series ever had a run, so the page never opened an SSE stream for either of them.
  expect(streamRequests).toEqual([]);
});
