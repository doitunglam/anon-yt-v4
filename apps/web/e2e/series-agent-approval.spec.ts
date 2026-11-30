import {
  card,
  checklist,
  createFinanceChannel,
  createSeries,
  expectStatus,
  openSeries,
  plannedEpisodes,
  readSeries,
  recordPlanEventRequests,
  setTopicStepApprover,
} from './support/series.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 3 (specs/changes/series/test-plan.md §2): a channel whose `series-plan` output type is
 * agent-approved runs draft -> measure -> review -> materialize and never pauses, so the page goes
 * from Drafting straight to Approved.
 *
 * The approver is changed through the API the channel editor itself calls (`review-map/topic`), and
 * the run is the real worker's; the assertion is that no `awaiting_approval` pause ever reaches the
 * page and the episodes are materialized in one pass.
 */
test('[REQ-series-005.S2] an agent-approved channel auto-approves after the checklist passes', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Full Vibe');
  // The `series-plan` output sits on the topic step, so switching that step to `auto` makes the
  // series plan agent-approved (the preset's only owner gate in this flow).
  await setTopicStepApprover(request, channel.id, 'auto');

  const series = await createSeries(request, channel.id, {
    title: 'Auto Approved',
    topic: 'Margin of safety',
    episodeCount: 3,
  });

  const streamRequests = recordPlanEventRequests(page);
  await openSeries(page, channel.id, series.id, 'Auto Approved');
  await expectStatus(page, 'None');
  await expect(plannedEpisodes(page).getByText('No planned episodes yet.')).toBeVisible();

  // Record every badge the page ever showed, so the journey can prove it never sat on `Proposed`.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __statusSeen: string[] }).__statusSeen = seen;
    const record = () => {
      const text = document.querySelector('.badge')?.textContent?.trim();
      if (text && seen.at(-1) !== text) seen.push(text);
    };
    record();
    new MutationObserver(record).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });

  await page.getByRole('button', { name: 'Generate Plan' }).click();

  // The worker runs the whole plan in one pass: the page lands on Approved with the episodes.
  await expectStatus(page, 'Approved');
  const approved = await readSeries(request, series.id);
  expect(approved.planStatus).toBe('approved');
  expect(approved.reviewRun).not.toBeNull();
  expect(approved.reviewRun!.passed).toBe(true);
  expect(approved.episodes.map((episode) => episode.order)).toEqual([1, 2, 3]);
  expect(approved.episodes.every((episode) => episode.status === 'planned')).toBe(true);

  // Every review round was recorded before materialize ran, and the last one passed every item.
  const lastRound = approved.reviewRun!.rounds.at(-1)!;
  expect(lastRound.allPassed).toBe(true);
  expect(lastRound.checks.every((check) => check.passed)).toBe(true);

  // The page: a passing checklist round, three ordered planned episodes, Rework only.
  await expect(checklist(page).getByRole('heading', { name: /Round \d+ — Passed/ })).toHaveCount(1);
  await expect(plannedEpisodes(page).locator('ol > li')).toHaveCount(3);
  await expect(plannedEpisodes(page).getByText('#1', { exact: true })).toBeVisible();
  await expect(plannedEpisodes(page).getByText('#3', { exact: true })).toBeVisible();
  await expect(
    plannedEpisodes(page).getByText(approved.episodes[0]!.title, { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rework Plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve Plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate Plan' })).toHaveCount(0);

  // It never paused: the page never displayed `Proposed` for this series.
  const seen = await page.evaluate(
    () => (window as unknown as { __statusSeen: string[] }).__statusSeen,
  );
  expect(seen).toEqual(['None', 'Drafting', 'Approved']);

  // The run was streamed as it happened, not replayed after the fact.
  expect(streamRequests).toEqual([`/series/${series.id}/plan/events`]);
  await expect(card(page, 'Series Plan Checklist')).toBeVisible();
});
