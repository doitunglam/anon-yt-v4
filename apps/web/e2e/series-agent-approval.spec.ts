import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import {
  createFinanceChannel,
  createSeries,
  readSeries,
  recordPlanEventRequests,
  setTopicStepApprover,
} from './support/series.js';
import {
  byId,
  checklistRows,
  episodeRows,
  episodesSection,
  expectSeriesStatus,
  openSeriesDetail,
} from './support/series-detail.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 5 (REQ-series-005.S2): on a channel whose topic step is approved by the agent, a passing
 * checklist auto-approves; the page goes No plan → Drafting → Approved with no Proposed stop and
 * shows the materialized episodes.
 */
test('[REQ-series-005.S2] [REQ-series-ui-007.S2] an agent-approved channel auto-approves after the checklist passes', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Full Vibe');
  await setTopicStepApprover(request, channel.id, 'auto');
  const series = await createSeries(request, channel.id, {
    title: 'Auto Approved',
    topic: 'Margin of safety',
    episodeCount: 3,
  });

  const streamRequests = recordPlanEventRequests(page);
  await openSeriesDetail(page, channel.id, series.id, 'Auto Approved');
  await expectSeriesStatus(page, 'No plan');
  await expect(episodesSection(page).getByText('No planned episodes yet')).toBeVisible();

  // Record every status the pill shows, so a Proposed stop in between cannot hide.
  await page.evaluate((testId) => {
    const seen: string[] = [];
    (window as unknown as { __statusSeen: string[] }).__statusSeen = seen;
    const record = () => {
      const text = document.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim();
      if (text && seen.at(-1) !== text) seen.push(text);
    };
    record();
    new MutationObserver(record).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, TID.entityStatusBadge);

  await byId(page, UI.generatePlanButton).click();
  await expectSeriesStatus(page, 'Approved');

  const approved = await readSeries(request, series.id);
  expect(approved.planStatus).toBe('approved');
  expect(approved.reviewRun!.passed).toBe(true);
  expect(approved.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);
  await expect(checklistRows(page)).toHaveCount(approved.reviewRun!.rounds.at(-1)!.checks.length);
  await expect(episodeRows(page)).toHaveCount(3);
  await expect(episodeRows(page).first()).toContainText('#1');
  await expect(episodeRows(page).first()).toContainText(approved.episodes[0]!.title);
  await expect(byId(page, UI.reworkPlanButton)).toBeVisible();
  await expect(byId(page, UI.approvePlanButton)).toHaveCount(0);
  await expect(byId(page, UI.generatePlanButton)).toHaveCount(0);

  const seen = await page.evaluate(
    () => (window as unknown as { __statusSeen: string[] }).__statusSeen,
  );
  expect(seen).toEqual(['No plan', 'Drafting', 'Approved']);
  expect(streamRequests).toEqual([`/series/${series.id}/plan/events`]);
});
