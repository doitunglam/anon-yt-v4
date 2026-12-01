import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  cutsCard,
  episodeHeader,
  openEpisode,
  outputCard,
  readEpisode,
  reworkForm,
  seedApprovedSeries,
  seedCuts,
  seedOutput,
  seedRun,
  seedStepStates,
  patchEpisode,
  stepCard,
  stepTasks,
  storedEvents,
  toastMessage,
} from './support/video.js';

/**
 * Journey 4 (specs/changes/video/test-plan.md §2): reworking a started step with the owner's notes.
 * The episode is `Held for review` at `material` with `investigation` and `script` already built; the
 * owner reworks `script` from the page, the later work is outddated at once, and the new run executes
 * from `script` forward so the episode finishes with rebuilt outputs and rebuilt cuts.
 *
 * The starting state is the one a real run leaves at its `material` gate (the rows are seeded, the
 * same way the Video IT layer seeds a paused run). Everything after the click is the real worker:
 * `episodes.rework` commits the run and the API enqueues `episode:admit`, the worker claims the new
 * run and executes `script` → `material` → `assembly` with the deterministic model.
 */
test('[REQ-video-010.S1] reworking a started script step with owner notes outdates later work, clears cuts and re-runs from script to Done', async ({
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

  // ---- The state a run leaves when it pauses at `material`: investigation and script built,
  //      material held with a proposed owner output, assembly still waiting, two cuts on screen.
  const heldRun = 'run_zz_c_j4_held';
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
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review');
  await expect(stepCard(page, 'script').locator('.badge').first()).toHaveText('Done');
  await expect(stepCard(page, 'material').locator('.badge').first()).toHaveText(
    'Waiting for review',
  );
  await expect(cutsCard(page).locator('tbody tr')).toHaveCount(2);
  const investigationBefore = await readEpisode(request, episodeId);

  // ---- 1. Rework `script` from its own form. The queue is held closed first, so the `episode:admit`
  //         the API enqueues stays queued: the state the owner's action committed is the episode's
  //         real state for as long as the journey needs, instead of a window a fast worker closes.
  //         The request itself is held open so the pending toast is observable too.
  const queue = await holdPlanQueue();
  const form = reworkForm(page, 'script');
  const notes = form.getByLabel('Rework Script');
  await notes.fill('Open on the 2008 crash');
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
  await form.getByRole('button', { name: 'Start' }).click();
  await started;
  await expect(toastMessage(page, 'Starting rework…')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Start' })).toBeDisabled();
  release();
  expect((await response).status()).toBe(200);
  await expect(toastMessage(page, 'Rework started')).toBeVisible();
  // The step is no longer a started step: it is queued for its new run, so its form is gone (and a
  // `waiting` episode offers no rework form at all).
  await expect(reworkForm(page, 'script')).toHaveCount(0);
  await expect(stepCard(page, 'script').locator('form')).toHaveCount(0);
  await page.unroute(`**/episodes/${episodeId}/steps/script/rework`);

  // ---- 2. The owner's action won at once: a new run owns the episode, `script` is re-running
  //         from round 1, the later steps and their outputs are outdated, and the old cuts are
  //         gone until the new shot list rebuilds them.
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
  // The earlier step is untouched: same outputs, still approved by the owner.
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

  // ---- 3. The new run is the real worker's: it starts at `script` (never re-running the
  //         investigation), rebuilds `script` forward, and finishes the episode.
  await queue.release();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Done', {
    timeout: 150_000,
  });
  const finished = await readEpisode(request, episodeId);
  expect(finished.status).toBe('done');
  expect(finished.activeRunId).toBe(reworkRunId);
  const tasks = await stepTasks(reworkRunId);
  expect(tasks[0]).toBe('episode.script.script');
  expect(tasks).not.toContain('episode.investigation.fact-sheet');
  expect(tasks).toContain('episode.material.moves');
  expect(tasks).toContain('episode.assembly.video');
  // The new run stored the owner's notes on its committed start input.
  const queued = (await storedEvents(reworkRunId))[0]!;
  expect(queued.type).toBe('queued');
  expect(
    (queued.payload as { startInput: { notes: string; fromStep: string } }).startInput,
  ).toEqual(expect.objectContaining({ notes: 'Open on the 2008 crash', fromStep: 'script' }));

  // The rebuilt work is on screen: investigation kept its output, the later steps and their
  // outputs are fresh, and the cuts are back and composed. (The step state rows keep whatever the
  // worker last wrote for a step it finished — only `assembly` is marked `done` by the final write —
  // so the rebuilt outputs, not the step badge, are what prove the re-run.)
  await expect(cutsCard(page).locator('tbody tr')).toHaveCount(finished.cuts.length);
  expect(finished.cuts.length).toBeGreaterThan(0);
  expect(finished.cuts.every((cut) => cut.status === 'composed')).toBe(true);
  const rebuiltScript = finished.steps.find((step) => step.step === 'script')!;
  expect(rebuiltScript.outputs.map((out) => `${out.name}:${out.status}`).sort()).toEqual(
    ['Disclaimer:approved', 'Script:approved', 'Shot list:approved', 'Voice-over:approved'].sort(),
  );
  const rebuiltMaterial = finished.steps.find((step) => step.step === 'material')!;
  expect(rebuiltMaterial.outputs.some((out) => out.status === 'outdated')).toBe(false);
  await expect(stepCard(page, 'script')).not.toContainText('Outdated');
  await expect(outputCard(page, 'investigation', 'Research').locator('.badge')).toHaveText(
    'Approved',
  );
});
