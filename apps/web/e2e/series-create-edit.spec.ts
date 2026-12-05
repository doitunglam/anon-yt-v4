import { PAIRWISE_CONTEXTS, isBelowSm, openContextPage } from './support/contexts.js';
import { expectAllStateOracles, expectRowRhythm } from './support/oracles.js';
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
 * Series list, edits its metadata, and sees the generate-plan readiness gate on a channel whose
 * output plan is refused.
 *
 * Runs against the real API, worker and web on the isolation slot, so the create and the edit go
 * through Postgres — no server state transition is mocked.
 */
test('[REQ-series-013.S1] [REQ-series-ui-001.S2] [REQ-series-001.S1] [REQ-series-014.S4] owner creates a series from the list, edits it, and an invalid channel plan blocks Generate Plan', async ({
  page,
  request,
}) => {
  const finance = await createFinanceChannel(request, 'Series Journeys');
  const empty = await createCustomChannel(request, 'Empty Outputs');
  // Recorded from the first navigation: a series with no plan must never open a stream.
  const streamRequests = recordPlanEventRequests(page);

  // ---- 1. Create from the selected channel's Series list.
  await page.goto(`/channels/${finance.id}/series`);
  await expect(page.getByRole('heading', { name: 'Series', level: 1 })).toBeVisible();
  await expect(page.getByText('No series yet', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New series' }).click();
  const dialog = page.getByRole('dialog', { name: 'New series' });
  await dialog.getByLabel('Series title').fill('SEC Deep Dives');
  await dialog.getByLabel('Topic').fill('Annual 10-K red flags');
  await dialog.getByLabel('Episode count').fill('4');
  await dialog.getByRole('button', { name: 'Create series' }).click();
  await expect(dialog).toBeHidden();
  await expect(toast(page, 'Series created')).toBeVisible();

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

test('[REQ-series-ui-001.S1] [REQ-series-ui-008.S2] [REQ-series-ui-010.S1] [UIC-H7] list rows and dialog fit across contexts', async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const channel = await createFinanceChannel(request, 'List layout');
  for (let index = 1; index <= 4; index++) {
    await createSeries(request, channel.id, {
      title: `Long series title ${index} ${'unbroken'.repeat(8)}`,
      episodeCount: 3,
    });
  }
  for (const spec of PAIRWISE_CONTEXTS) {
    const opened = await openContextPage(browser, spec);
    try {
      const page = opened.page;
      await page.goto(`/channels/${channel.id}/series`);
      await expect(page.getByRole('heading', { name: 'Series', level: 1 })).toBeVisible();
      await expect(page.getByText('No plan').first()).toBeVisible();
      await expectAllStateOracles(page, spec, 'list', { axe: true });
      const rows = page.getByTestId('series-row');
      await expect(rows).toHaveCount(3);
      await expectRowRhythm(rows, { label: 'series list' });
      await page.getByRole('button', { name: 'Show more' }).click();
      await expect(rows).toHaveCount(4);
      await expectRowRhythm(rows, { label: 'expanded series list' });
      await expectAllStateOracles(page, spec, 'expanded list');
      const opener = page.getByRole('button', { name: 'New series' });
      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'New series' });
      await expect(dialog).toBeVisible();
      if (isBelowSm(spec.viewport)) {
        const bounds = await dialog.boundingBox();
        expect(bounds?.width).toBe(spec.viewport.width);
        expect(bounds?.height).toBe(spec.viewport.height);
      }
      await expectAllStateOracles(page, spec, 'new series dialog', { axe: true });
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    } finally {
      await opened.close();
    }
  }
});

test('[REQ-series-ui-001.S3] [REQ-series-ui-001.S4] [REQ-series-ui-001.S5] navigation follows the current channel', async ({
  page,
  request,
}) => {
  const first = await createFinanceChannel(request, 'Navigation first');
  const second = await createFinanceChannel(request, 'Navigation second');
  await page.goto('/channels');
  const series = page.getByRole('link', { name: 'Series' });
  await expect(series).toHaveAttribute('aria-disabled', 'true');
  await series.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Select a channel first');
  await page.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: first.name }).click();
  await expect(series).toHaveAttribute('href', `/channels/${first.id}/series`);
  await series.click();
  await page.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: second.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}/series$`));
  await page.goto(`/channels/${second.id}`);
  await expect(page.getByRole('heading', { name: 'Series' })).toHaveCount(0);
});

test('[REQ-series-ui-001.S6] refusal and cancelled close preserve a create draft', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Refused series');
  await page.goto(`/channels/${channel.id}/series`);
  await page.getByRole('button', { name: 'New series' }).click();
  const dialog = page.getByRole('dialog', { name: 'New series' });
  await dialog.getByLabel('Series title').fill('Draft title');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog.getByLabel('Series title')).toHaveValue('Draft title');
  await page.route('**/channels/*/series', async (route) => {
    if (route.request().method() === 'POST')
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'BAD_REQUEST', message: 'Title already exists' }),
      });
    else await route.continue();
  });
  await dialog.getByRole('button', { name: 'Create series' }).click();
  await expect(page.getByText(/Title already exists/)).toBeVisible();
  await expect(dialog.getByLabel('Series title')).toHaveValue('Draft title');
  const listed = await request.get(`${apiUrl()}/channels/${channel.id}/series`);
  expect(await listed.json()).toEqual([]);
});
