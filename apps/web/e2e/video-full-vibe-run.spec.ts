import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  READY_MOVE_ID,
  activityZone,
  cancelButton,
  cutRows,
  cutsCard,
  draftLink,
  episodePlayer,
  eventTypes,
  openEpisode,
  previewSection,
  produceButton,
  readEpisode,
  seedApprovedSeries,
  statusBadge,
  toastMessage,
} from './support/video.js';

/**
 * Journey 3 (`specs/changes/video/test-list.md` TL-V018): the full-vibe unattended run. Every
 * output is agent-approved, so the episode runs `investigation` → `script` → `material` →
 * `assembly` to `Done` with no hold at all; the owner then reads the flat `Cuts` rows (no raw
 * `<table>`), the fixed `EpisodeComposition` in `EpisodePlayer` with `data-preview-painted="true"`
 * and `[data-beat]`, and the `Download draft` link.
 */
test('[REQ-video-005.S2] [REQ-video-016.S2] [REQ-video-ui-006.S1] [REQ-video-ui-007.S1] a full-vibe episode runs unattended to Done with every output agent-approved, flat cuts rows, painted player, and draft link', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Full Vibe Video',
    title: 'Unattended',
    episodeCount: 1,
    ownerKinds: [],
    prefix: 'zz_c_journey3',
  });
  const episode = seeded.episodes[0]!;

  await openEpisode(page, episode.id, episode.title);
  await expect(statusBadge(page)).toHaveText('Planned');
  await expect(activityZone(page)).toHaveCount(0);

  // ---- 1. Produce from the episode page.
  await produceButton(page).click();
  await expect(toastMessage(page, 'Episode queued')).toBeVisible();

  // ---- 2. It runs to Done with no hold in between: no Approve, and Cancel/ActivityZone gone once finished.
  await expect(statusBadge(page)).toHaveText('Done', { timeout: 150_000 });
  await expect(activityZone(page)).toHaveCount(0);
  await expect(
    page.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toHaveCount(0);
  await expect(cancelButton(page)).toHaveCount(0);
  await expect(produceButton(page)).toHaveCount(0);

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

  // ---- 3. The flat Cuts rows (no raw <table>): chapter.order, timing, narration, intent,
  //         Composed status pill, and Move link pointing at `/playbook/<moveId>` (never `-vN`).
  const cuts = cutsCard(page);
  await expect(cuts).toBeVisible();
  await expect(cuts.getByRole('table')).toHaveCount(0);
  expect(detail.cuts.length).toBeGreaterThan(0);
  if (detail.cuts.length > 4) {
    await cuts.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }).click();
  }
  await expect(cutRows(page)).toHaveCount(detail.cuts.length);
  const first = detail.cuts[0]!;
  const firstRow = cutRows(page).first();
  await expect(firstRow).toContainText(`${first.chapterOrder}.${first.order}`);
  await expect(firstRow).toContainText(`${first.startSec.toFixed(1)}–${first.endSec.toFixed(1)} s`);
  await expect(firstRow).toContainText('Composed');
  await expect(
    firstRow.getByRole(UI.episodeCutMoveLink.role, { name: UI.episodeCutMoveLink.name }),
  ).toHaveAttribute('href', `/playbook/${READY_MOVE_ID}`);

  // Expanding reveals full narration, scene need intent, and CategoryText evidence
  await firstRow.getByTestId(TID.rowToggle).click();
  await expect(firstRow).toContainText(first.narration);
  await expect(firstRow).toContainText(first.sceneNeed.intent);

  for (const cut of detail.cuts) {
    expect(cut.status).toBe('composed');
    expect(cut.moveUseId).not.toBeNull();
    expect(cut.moveVersionId).toBe(`${READY_MOVE_ID}-v1`);
  }

  // ---- 4. The preview: fixed EpisodeComposition with data-preview-painted="true", [data-beat],
  //         and the draft download link.
  await expect(previewSection(page)).toBeVisible();
  await expect(episodePlayer(page)).toBeVisible();
  await expect(episodePlayer(page)).toHaveAttribute('data-preview-frame', '');
  await expect(episodePlayer(page)).toHaveAttribute('data-preview-buffering', 'false');
  await expect(episodePlayer(page).locator('[data-preview-composition]')).toHaveAttribute(
    'data-preview-painted',
    'true',
  );
  const beats = await episodePlayer(page)
    .locator('[data-beat]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-beat')));
  expect(beats).toContain('land');
  await expect(draftLink(page)).toHaveAttribute('href', `/media/episodes/${episode.id}/draft.mp4`);
});
