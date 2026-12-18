import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  activityZone,
  cutRows,
  openEpisode,
  outputCard,
  patchEpisode,
  readEpisode,
  reworkStepButton,
  reworkStepModal,
  seedApprovedSeries,
  seedCuts,
  seedOutput,
  seedRun,
  seedStepStates,
  stepCard,
  stepTasks,
  statusBadge,
  storedEvents,
  toastMessage,
} from './support/video.js';

/**
 * Journey 4 (`specs/changes/video/test-list.md` TL-V019): reworking a started step with owner
 * notes through the `Rework step` `EditorModal` (`RULE-dialog-save` trigger class).
 */
test('[REQ-video-010.S1] [REQ-video-ui-008.S1] reworking a started script step via Rework step modal outdates later work, clears cuts, focuses activity, and re-runs from script to Done', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Rework Video',
    title: 'Reworked',
    episodeCount: 1,
    ownerKinds: [],
    prefix: 'zz_c_journey4',
  });
  const episodeId = seeded.episodes[0]!.id;
  const typeOf = (kind: string) => seeded.outputTypes.find((type) => type.kind === kind)!;
  const factSheet = typeOf('fact-sheet');
  const script = typeOf('script');

  const heldRun = `run_${episodeId}_held`;
  await seedRun(heldRun, 'awaiting_approval', `episode-production:${episodeId}`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'episode.investigation.fact-sheet' } },
    { type: 'step', payload: { node: 'episode.script.script' } },
    { type: 'awaiting_approval' },
  ]);
  await seedStepStates(episodeId, {
    investigation: 'done',
    script: 'done',
    material: 'held',
    assembly: 'waiting',
  });
  await seedOutput(episodeId, {
    id: `${episodeId}:${factSheet.id}`,
    outputTypeId: factSheet.id,
    step: 'investigation',
    kind: 'fact-sheet',
    name: 'Research',
    approver: 'owner',
    status: 'approved',
    approvedBy: 'owner',
    content: { focalPoint: 'The footnote is the story', facts: [] },
    checklist: factSheet.checklist,
  });
  await seedOutput(episodeId, {
    id: `${episodeId}:${script.id}`,
    outputTypeId: script.id,
    step: 'script',
    kind: 'script',
    name: 'Script',
    approver: 'owner',
    status: 'approved',
    approvedBy: 'owner',
    content: {
      chapters: [
        { order: 1, title: 'The question', text: 'Old script.', spokenText: 'Old script.' },
      ],
    },
    checklist: script.checklist,
  });
  await seedCuts(episodeId, [
    { id: `${episodeId}:1:1`, chapterOrder: 1, order: 1, narration: 'First old cut.' },
    { id: `${episodeId}:1:2`, chapterOrder: 1, order: 2, narration: 'Second old cut.' },
  ]);
  await patchEpisode(episodeId, {
    status: 'held',
    activeRunId: heldRun,
    threadId: heldRun,
    currentStep: 'material',
    requestedAt: new Date().toISOString(),
    pendingAction: { kind: 'resume' },
  });

  await openEpisode(page, episodeId, seeded.episodes[0]!.title);
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  await expect(stepCard(page, 'script')).toContainText('Done');
  await expect(stepCard(page, 'material')).toContainText('Waiting for review');
  await expect(cutRows(page)).toHaveCount(2);
  // Zero inline rework inputs in the page flow
  await expect(
    stepCard(page, 'script').getByRole(UI.reworkNotesInput.role, {
      name: UI.reworkNotesInput.name,
    }),
  ).toHaveCount(0);
  const investigationBefore = await readEpisode(request, episodeId);

  // ---- 1. Rework `script` through its `Rework step` EditorModal.
  const queue = await holdPlanQueue();
  await reworkStepButton(page, 'Script').click();
  const modal = reworkStepModal(page);
  await expect(modal).toBeVisible();
  await modal
    .getByRole(UI.reworkNotesInput.role, { name: UI.reworkNotesInput.name })
    .fill('Open on the 2008 crash');

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let intercepted!: () => void;
  const started = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  let held = false;
  await page.route(`**/episodes/${episodeId}/steps/script/rework`, async (route) => {
    if (held) {
      await route.continue();
      return;
    }
    held = true;
    intercepted();
    await gate;
    await route.continue();
  });

  const response = page.waitForResponse(
    (res) =>
      res.url().endsWith(`/episodes/${episodeId}/steps/script/rework`) &&
      res.request().method() === 'POST',
  );
  const startBtn = modal.getByRole(UI.startEpisodeReworkButton.role, {
    name: UI.startEpisodeReworkButton.name,
  });
  await startBtn.click();
  await started;
  await expect(toastMessage(page, 'Starting rework…')).toBeVisible();
  await expect(startBtn).toBeDisabled();
  release();
  expect((await response).status()).toBe(200);
  await expect(modal).toHaveCount(0);
  await expect(toastMessage(page, 'Rework started')).toBeVisible();
  await expect(reworkStepButton(page, 'Script')).toHaveCount(0);
  await expect
    .poll(() =>
      activityZone(page).evaluate(
        (el) => el === document.activeElement || el.contains(document.activeElement),
      ),
    )
    .toBe(true);
  await page.unroute(`**/episodes/${episodeId}/steps/script/rework`);

  // ---- 2. New run owns the episode; later steps/outputs are outdated and cuts cleared.
  const reworked = await readEpisode(request, episodeId);
  const reworkRunId = reworked.activeRunId!;
  expect(reworkRunId).not.toBe(heldRun);
  expect(reworked.status).toBe('waiting');
  expect(reworked.steps.find((step) => step.step === 'script')!.round).toBe(1);
  expect(reworked.steps.map((step) => `${step.step}:${step.state}`)).toEqual([
    'investigation:done',
    'script:waiting',
    'material:outdated',
    'assembly:outdated',
  ]);
  expect(reworked.cuts).toEqual([]);
  const investigationAfter = reworked.steps.find((step) => step.step === 'investigation')!;
  const investigationBeforeStep = investigationBefore.steps.find(
    (step) => step.step === 'investigation',
  )!;
  expect(
    investigationAfter.outputs.map((out) => `${out.id}:${out.status}:${out.approvedBy}`),
  ).toEqual(
    investigationBeforeStep.outputs.map((out) => `${out.id}:${out.status}:${out.approvedBy}`),
  );
  expect(
    reworked.steps
      .filter((step) => step.step === 'material' || step.step === 'assembly')
      .flatMap((step) => step.outputs)
      .every((out) => out.status === 'outdated' || out.status === 'skipped'),
  ).toBe(true);

  // ---- 3. Real worker finishes from `script` forward.
  await queue.release();
  await expect(statusBadge(page)).toHaveText('Done', { timeout: 150_000 });
  const finished = await readEpisode(request, episodeId);
  expect(finished.status).toBe('done');
  expect(finished.activeRunId).toBe(reworkRunId);
  const tasks = await stepTasks(reworkRunId);
  expect(tasks[0]).toBe('episode.script.script');
  expect(tasks).not.toContain('episode.investigation.fact-sheet');
  expect(tasks).toContain('episode.material.moves');
  expect(tasks).toContain('episode.assembly.video');
  const queued = (await storedEvents(reworkRunId))[0]!;
  expect(queued.type).toBe('queued');
  expect(
    (queued.payload as { startInput: { notes: string; fromStep: string } }).startInput,
  ).toEqual(expect.objectContaining({ notes: 'Open on the 2008 crash', fromStep: 'script' }));

  if (finished.cuts.length > 4) {
    await page.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }).click();
  }
  await expect(cutRows(page)).toHaveCount(finished.cuts.length);
  expect(finished.cuts.length).toBeGreaterThan(0);
  expect(finished.cuts.every((cut) => cut.status === 'composed')).toBe(true);
  const rebuiltScript = finished.steps.find((step) => step.step === 'script')!;
  expect(rebuiltScript.outputs.map((out) => `${out.name}:${out.status}`).sort()).toEqual(
    ['Disclaimer:approved', 'Script:approved', 'Shot list:approved', 'Voice-over:approved'].sort(),
  );
  const rebuiltMaterial = finished.steps.find((step) => step.step === 'material')!;
  expect(rebuiltMaterial.outputs.some((out) => out.status === 'outdated')).toBe(false);
  await expect(stepCard(page, 'script')).not.toContainText('Outdated');
  await expect(outputCard(page, 'investigation', 'Research')).toContainText('Approved');
  void TID;
});
