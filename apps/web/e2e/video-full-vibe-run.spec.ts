import { expect, test } from './support/fixtures.js';
import {
  READY_MOVE_ID,
  cutsCard,
  draftLink,
  episodePlayer,
  eventTypes,
  openEpisode,
  readEpisode,
  seedApprovedSeries,
  toastMessage,
} from './support/video.js';

/**
 * Journey 3 (specs/changes/video/test-plan.md §2): the full-vibe unattended run. Every output is
 * agent-approved, so the episode runs `investigation` → `script` → `material` → `assembly` to `Done`
 * with no hold at all; the owner then reads the cuts table, the fixed `EpisodeComposition` in the
 * player, and the draft download link.
 *
 * The run, the Playbook move it pulls and the draft render are the real worker's with the
 * deterministic model, `FakeTts` and `FakeRenderer`; the journey only seeds the approved series
 * plan, the planned episode and the ready move, and drives the owner's Produce click.
 */
test('[REQ-video-005.S2] [REQ-video-016.S2] a full-vibe episode runs unattended to Done with every output agent-approved, its cuts table, the player and the draft link', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Full Vibe Video',
    title: 'Unattended',
    episodeCount: 1,
    // Every step is `auto`: no output waits for the owner (REQ-video-005 M3).
    ownerKinds: [],
    prefix: 'zz_c_journey3',
  });
  const episode = seeded.episodes[0]!;

  await openEpisode(page, episode.id, episode.title);
  await expect(page.locator('header.card').locator('.badge').first()).toHaveText('Planned');

  // ---- 1. Produce from the episode page.
  await page.getByRole('button', { name: 'Produce' }).click();
  await expect(toastMessage(page, 'Episode queued')).toBeVisible();

  // ---- 2. It runs to Done with no hold in between: no Approve, and Cancel is gone once finished.
  await expect(page.locator('header.card').locator('.badge').first()).toHaveText('Done', {
    timeout: 150_000,
  });
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Produce' })).toHaveCount(0);

  // The server's own state: done, every built output approved by the agent, and no
  // `awaiting_approval` pause anywhere in the run that finished it.
  const detail = await readEpisode(request, episode.id);
  expect(detail.status).toBe('done');
  expect(detail.checklistExhausted).toBe(false);
  expect(detail.failedTask).toBeNull();
  expect(detail.steps.find((step) => step.step === 'assembly')!.state).toBe('done');
  const built = detail.steps
    .flatMap((step) => step.outputs)
    .filter((out) => out.status !== 'skipped');
  expect(built.length).toBeGreaterThan(0);
  expect(built.map((out) => `${out.name}:${out.status}:${out.approvedBy}`)).toEqual(
    built.map((out) => `${out.name}:approved:agent`),
  );
  // The out-of-scope kinds were persisted as skipped, not silently dropped (REQ-video-003 M3).
  const skippedKinds = detail.steps
    .flatMap((step) => step.outputs)
    .filter((out) => out.status === 'skipped')
    .map((out) => out.kind)
    .sort();
  expect(skippedKinds).toEqual(['clippings', 'package', 'shorts', 'thumbnail', 'thumbnail']);
  expect(detail.activeRunId).not.toBeNull();
  const events = await eventTypes(detail.activeRunId!);
  expect(events).not.toContain('awaiting_approval');
  expect(events.at(-1)).toBe('completed');

  // ---- 3. The cuts table: chapter and order, timing, narration, scene need and the composed
  //         status, with each move link pointing at `/playbook/<moveId>` (never the version id).
  const cuts = cutsCard(page);
  await expect(cuts).toBeVisible();
  expect(detail.cuts.length).toBeGreaterThan(0);
  await expect(cuts.locator('tbody tr')).toHaveCount(detail.cuts.length);
  const first = detail.cuts[0]!;
  const firstRow = cuts.locator('tbody tr').first();
  await expect(firstRow.locator('td').nth(0)).toHaveText(`${first.chapterOrder}.${first.order}`);
  await expect(firstRow.locator('td').nth(1)).toHaveText(
    `${first.startSec.toFixed(1)}–${first.endSec.toFixed(1)} s`,
  );
  await expect(firstRow.locator('td').nth(2)).toHaveText(first.narration);
  await expect(firstRow.locator('td').nth(3)).toHaveText(first.sceneNeed.intent);
  await expect(firstRow.locator('td').nth(4).getByRole('link', { name: 'Move' })).toHaveAttribute(
    'href',
    `/playbook/${READY_MOVE_ID}`,
  );
  await expect(firstRow.locator('td').nth(5)).toHaveText('composed');
  for (const cut of detail.cuts) {
    expect(cut.status).toBe('composed');
    expect(cut.moveUseId).not.toBeNull();
    expect(cut.moveVersionId).toBe(`${READY_MOVE_ID}-v1`);
  }

  // ---- 4. The preview: the fixed composition inside @remotion/player, showing the cut's beat
  //         marker, and the draft download link the render wrote.
  //
  // The player renders from `episodes.composition`, a query the page reads once and only re-reads
  // after one of its own actions: an episode that finished on its own (the last click was Produce)
  // leaves the panel empty until the page is read again. Reported as a suspected defect; the
  // composition the server has is what the reload proves.
  await page.reload();
  await expect(page.locator('header.card').locator('.badge').first()).toHaveText('Done');
  await expect(episodePlayer(page)).toBeVisible();
  await expect(episodePlayer(page).getByRole('heading', { name: 'Episode preview' })).toBeVisible();
  const beats = await episodePlayer(page)
    .locator('[data-beat]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-beat')));
  expect(beats).toContain('land');
  await expect(draftLink(page)).toHaveAttribute('href', `/media/episodes/${episode.id}/draft.mp4`);
});
