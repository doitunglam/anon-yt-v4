import { UI } from '../src/shared/ui/lib/test-ids.js';
import { createFinanceChannel, createSeries, readSeries } from './support/series.js';
import {
  byId,
  episodeRows,
  expectSeriesStatus,
  openSeriesDetail,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';
import { expectReflow } from './support/oracles.js';

/**
 * P2-R9 (REQ-series-005.S4): a Series plan run viewed on /jobs/$runId shows no Approve, Reject,
 * or Cancel controls, offers one "Open series" link while the series exists, and approving the
 * plan on the Series page afterwards still materializes the planned episodes.
 */
test('[REQ-series-005.S4] job detail hides decision controls for a Series run and links to the Series page', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Jobs Guard UI');
  const series = await createSeries(request, channel.id, {
    title: 'Guard UI Series',
    topic: 'Cash conversion cycles',
    episodeCount: 3,
  });

  await openSeriesDetail(page, channel.id, series.id, 'Guard UI Series');
  await byId(page, UI.generatePlanButton).click();
  await expectSeriesStatus(page, 'Proposed');

  const proposed = await readSeries(request, series.id);
  expect(proposed.activeRunId).toBeTruthy();
  const runId = proposed.activeRunId!;

  // Visit the generic job detail page for this Series plan run.
  await page.goto(`/jobs/${runId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Series plan' })).toBeVisible();

  // P2-R9: no Approve, Reject, or Cancel controls on the job page.
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);

  // P2-R9: one link "Open series" navigates back to the Series page.
  const openSeriesLink = page.getByRole('link', { name: 'Open series' });
  await expect(openSeriesLink).toBeVisible();
  await openSeriesLink.click();

  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series/${series.id}$`));
  await expectSeriesStatus(page, 'Proposed');

  // Approving on the Series page afterwards still materializes the planned episodes.
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(episodeRows(page)).toHaveCount(3);
});

/** `RULE-responsive`: the widest status word stays whole inside the Jobs card on a 320px phone. */
test('[REQ-series-005.S4] [UIC-B3] the Jobs list shows a whole Awaiting approval status at 320px', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Jobs Phone UI');
  const series = await createSeries(request, channel.id, {
    title: 'Phone UI Series',
    topic: 'Cash conversion cycles',
    episodeCount: 3,
  });
  await openSeriesDetail(page, channel.id, series.id, 'Phone UI Series');
  await byId(page, UI.generatePlanButton).click();
  await expectSeriesStatus(page, 'Proposed');

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  const needsYou = page.getByRole('region', { name: 'Needs you' });
  const row = needsYou.getByRole('article').filter({ hasText: 'Phone UI Series' });
  const status = row.getByText('Awaiting approval');
  await expect(status).toBeVisible();
  const [statusBox, rowBox] = await Promise.all([status.boundingBox(), row.boundingBox()]);
  expect(statusBox!.x + statusBox!.width).toBeLessThanOrEqual(rowBox!.x + rowBox!.width - 10);
  const { text, box } = await status.evaluate((item) => ({
    text: item.scrollWidth,
    box: item.clientWidth,
  }));
  expect(text).toBeLessThanOrEqual(box + 1);
  await expectReflow(page, 'jobs list at 320px');

  await row.getByRole('button', { name: 'Open series' }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series/${series.id}$`));
});
