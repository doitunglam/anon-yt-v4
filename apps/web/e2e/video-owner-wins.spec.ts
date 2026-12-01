import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  applyWorkerHoldWrite,
  applyWorkerOutputWrite,
  cancelButton,
  episodeHeader,
  eventTypes,
  openEpisode,
  outputCard,
  patchEpisode,
  produceButton,
  readEpisode,
  reworkForm,
  runStatus,
  seedApprovedSeries,
  seedOutput,
  seedRun,
  seedStepStates,
  stepCard,
  stepTasks,
  toastMessage,
  toastPattern,
} from './support/video.js';

/**
 * Journey 5 (specs/changes/video/test-plan.md §2): the stale-tab / concurrent-action journey. The
 * owner always wins — a cancel commits first and the in-flight worker's own write is refused; a
 * tab that is a step behind loses its Approve with a CONFLICT and re-reads the server; and a rework
 * supersedes a stale run so the rework run owns the episode to the end.
 *
 * The worker's in-flight writes are applied as the exact compare-and-set statements it issues
 * (`applyWorkerOutputWrite`, `applyWorkerHoldWrite`) after the owner's action committed, which is
 * what the journey is about: they update nothing. Every state the page shows is read back from the
 * server, and the rework's new run is the real worker's.
 */
test('[REQ-video-011.S1] [REQ-video-011.S2] [REQ-video-018.S5] the owner cancel and rework win over in-flight worker writes, and a stale tab loses its Approve with CONFLICT and re-reads the server', async ({
  context,
  page: tabA,
  request,
}) => {
  test.setTimeout(240_000);

  // Two channels: the first holds the owner's gates (a proposed `Research` the stale tab
  // approves), the second runs unattended so the rework of a held episode can complete.
  const gated = await seedApprovedSeries(request, {
    name: 'Owner Wins',
    title: 'Owner Wins',
    episodeCount: 2,
    ownerKinds: ['fact-sheet'],
    prefix: 'zz_c_j5_gated',
  });
  const auto = await seedApprovedSeries(request, {
    name: 'Owner Wins Auto',
    title: 'Owner Wins Auto',
    episodeCount: 1,
    ownerKinds: [],
    prefix: 'zz_c_j5_auto',
  });
  const [ep1, ep2] = gated.episodes;
  const ep3 = auto.episodes[0]!;
  const research = gated.outputTypes.find((type) => type.kind === 'fact-sheet')!;
  const script = gated.outputTypes.find((type) => type.kind === 'script')!;

  // ---- 1. `ep_1` is `producing` mid-`script` on `run_1`, with the worker's own step writes
  //         committed and its run row held so nothing advances while the owner acts.
  const run1 = 'run_zz_c_j5_ep1_r1';
  await seedRun(run1, 'running', `episode-production:${ep1!.id}`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'episode.investigation.fact-sheet' } },
    { type: 'step', payload: { node: 'episode.script.script' } },
  ]);
  await seedStepStates(ep1!.id, { investigation: 'done', script: 'running' });
  await seedOutput(ep1!.id, {
    id: `${ep1!.id}:${research.id}`,
    outputTypeId: research.id,
    step: 'investigation',
    kind: 'fact-sheet',
    name: 'Research',
    approver: 'owner',
    status: 'approved',
    approvedBy: 'owner',
    checklist: research.checklist,
  });
  await patchEpisode(ep1!.id, {
    status: 'producing',
    activeRunId: run1,
    threadId: run1,
    currentStep: 'script',
  });

  // The seeded run is `running` with no job behind it, so nothing but the owner's own actions can
  // move this episode: the worker writes are applied by hand where the journey needs them.
  {
    await openEpisode(tabA, ep1!.id, ep1!.title);
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Producing');
    await expect(tabA.locator('section[aria-label="Live production"]')).toBeVisible();
    await expect(stepCard(tabA, 'script').locator('.badge').first()).toHaveText('Running');

    // ---- 2. The owner cancels while the step runs: the toast, the badge, and the action set the
    //         cancelled episode offers (Produce back, Cancel gone).
    await cancelButton(tabA).click();
    await expect(toastMessage(tabA, 'Episode cancelled')).toBeVisible();
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Cancelled');
    await expect(cancelButton(tabA)).toHaveCount(0);
    await expect(produceButton(tabA)).toBeEnabled();
    expect((await readEpisode(request, ep1!.id)).status).toBe('cancelled');

    // ---- 3. The in-flight worker's own writes land after the cancel and update nothing: the
    //         output it was saving and the step-done gate it was about to write are both refused,
    //         so the episode is never overwritten back to `producing` or `held`.
    expect(
      await applyWorkerOutputWrite(ep1!.id, run1, {
        id: `${ep1!.id}:${script.id}`,
        outputTypeId: script.id,
        step: 'script',
        kind: 'script',
        name: 'Script',
      }),
    ).toBe(0);
    expect(await applyWorkerHoldWrite(ep1!.id, run1, 'script')).toBe(0);

    await tabA.reload();
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Cancelled');
    const afterWorker = await readEpisode(request, ep1!.id);
    expect(afterWorker.status).toBe('cancelled');
    expect(afterWorker.steps.find((step) => step.step === 'script')!.outputs).toEqual([]);
    // The run ends on the owner's single `cancelled` event: nothing was appended after it.
    const run1Events = await eventTypes(run1);
    expect(run1Events.at(-1)).toBe('cancelled');
    expect(run1Events).not.toContain('failed');
    expect(run1Events.filter((type) => type === 'cancelled')).toHaveLength(1);
    expect(await runStatus(run1)).toBe('cancelled');

    // ---- 4. `ep_2` is held at `script` with a proposed owner output, and the owner has it open in
    //         two tabs.
    const run2 = 'run_zz_c_j5_ep2_r1';
    await seedRun(run2, 'awaiting_approval', `episode-production:${ep2!.id}`, [
      { type: 'queued' },
      { type: 'running' },
      { type: 'step', payload: { node: 'episode.investigation.fact-sheet' } },
      { type: 'step', payload: { node: 'episode.script.script' } },
      { type: 'awaiting_approval' },
    ]);
    await seedStepStates(ep2!.id, { investigation: 'held', script: 'done' });
    await seedOutput(ep2!.id, {
      id: `${ep2!.id}:${research.id}`,
      outputTypeId: research.id,
      step: 'investigation',
      kind: 'fact-sheet',
      name: 'Research',
      approver: 'owner',
      status: 'proposed',
      checklist: research.checklist,
    });
    await patchEpisode(ep2!.id, {
      status: 'held',
      activeRunId: run2,
      threadId: run2,
      currentStep: 'script',
      requestedAt: new Date().toISOString(),
      pendingAction: { kind: 'resume' },
    });

    await openEpisode(tabA, ep2!.id, ep2!.title);
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Held for review');
    await expect(
      outputCard(tabA, 'investigation', 'Research').getByRole('button', { name: 'Approve' }),
    ).toBeEnabled();

    const tabB = await context.newPage();
    await openEpisode(tabB, ep2!.id, ep2!.title);
    await expect(episodeHeader(tabB).locator('.badge').first()).toHaveText('Held for review');

    await cancelButton(tabA).click();
    await expect(toastMessage(tabA, 'Episode cancelled')).toBeVisible();
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Cancelled');

    // ---- 5. `tabB` is stale. Its Approve is refused with CONFLICT, the page re-reads the server,
    //         and no review control survives on the cancelled episode.
    const staleApprove = outputCard(tabB, 'investigation', 'Research').getByRole('button', {
      name: 'Approve',
    });
    await expect(staleApprove).toBeEnabled();
    await staleApprove.click();
    await expect(toastPattern(tabB, /^Could not approve output:/)).toBeVisible();
    await expect(episodeHeader(tabB).locator('.badge').first()).toHaveText('Cancelled');
    await expect(
      outputCard(tabB, 'investigation', 'Research').getByRole('button', { name: 'Approve' }),
    ).toHaveCount(0);
    await expect(cancelButton(tabB)).toHaveCount(0);
    await expect(produceButton(tabB)).toBeEnabled();

    const staleResult = await readEpisode(request, ep2!.id);
    expect(staleResult.status).toBe('cancelled');
    const staleResearch = staleResult.steps
      .flatMap((step) => step.outputs)
      .find((out) => out.name === 'Research' && out.step === 'investigation')!;
    expect(staleResearch.status).toBe('proposed');
    expect(staleResearch.approvedBy).toBeNull();
    await tabB.close();

    // ---- 6. Rework racing a stale resume: `ep_3` is held at `script` and its run still has a
    //         resume pending. The owner reworks `script`; the rework supersedes that run and its
    //         own run takes `ep_3` to `Done`.
    const run3 = 'run_zz_c_j5_ep3_r1';
    await seedRun(run3, 'awaiting_approval', `episode-production:${ep3.id}`, [
      { type: 'queued' },
      { type: 'running' },
      { type: 'step', payload: { node: 'episode.investigation.fact-sheet' } },
      { type: 'step', payload: { node: 'episode.script.script' } },
      { type: 'awaiting_approval' },
    ]);
    await seedStepStates(ep3.id, { investigation: 'done', script: 'held', material: 'waiting' });
    await seedOutput(ep3.id, {
      id: `${ep3.id}:${auto.outputTypes.find((type) => type.kind === 'fact-sheet')!.id}`,
      outputTypeId: auto.outputTypes.find((type) => type.kind === 'fact-sheet')!.id,
      step: 'investigation',
      kind: 'fact-sheet',
      name: 'Research',
      approver: 'owner',
      status: 'approved',
      approvedBy: 'owner',
    });
    await seedOutput(ep3.id, {
      id: `${ep3.id}:${auto.outputTypes.find((type) => type.kind === 'script')!.id}`,
      outputTypeId: auto.outputTypes.find((type) => type.kind === 'script')!.id,
      step: 'script',
      kind: 'script',
      name: 'Script',
      approver: 'owner',
      status: 'proposed',
    });
    await patchEpisode(ep3.id, {
      status: 'held',
      activeRunId: run3,
      threadId: run3,
      currentStep: 'script',
      requestedAt: new Date().toISOString(),
      pendingAction: { kind: 'resume' },
    });

    await openEpisode(tabA, ep3.id, ep3.title);
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Held for review');
    await expect(reworkForm(tabA, 'script')).toBeVisible();

    // The queue is held closed so the committed rework state is the episode's real state until
    // this journey lets the new run start — the stale run has no window to be resumed in.
    const queue = await holdPlanQueue();
    try {
      const form = reworkForm(tabA, 'script');
      await form.getByLabel('Rework Script').fill('Tighter opening');
      const reworked = tabA.waitForResponse(
        (response) =>
          response.url().endsWith(`/episodes/${ep3.id}/steps/script/rework`) &&
          response.request().method() === 'POST',
      );
      await form.getByRole('button', { name: 'Start' }).click();
      expect((await reworked).status()).toBe(200);
      await expect(toastMessage(tabA, 'Rework started')).toBeVisible();

      const afterRework = await readEpisode(request, ep3.id);
      const reworkRun = afterRework.activeRunId!;
      expect(reworkRun).not.toBe(run3);
      expect(afterRework.status).toBe('waiting');

      // The stale run is closed by the same transaction, and the worker writes it still had in
      // flight are refused: the episode belongs to the rework run only.
      expect(await runStatus(run3)).toBe('cancelled');
      expect(
        await applyWorkerOutputWrite(ep3.id, run3, {
          id: `${ep3.id}:${auto.outputTypes.find((type) => type.kind === 'script')!.id}`,
          outputTypeId: auto.outputTypes.find((type) => type.kind === 'script')!.id,
          step: 'script',
          kind: 'script',
          name: 'Script',
        }),
      ).toBe(0);
      expect(await applyWorkerHoldWrite(ep3.id, run3, 'script')).toBe(0);
      const stillRework = await readEpisode(request, ep3.id);
      expect(stillRework.status).toBe('waiting');
      expect(stillRework.activeRunId).toBe(reworkRun);

      // ---- 7. The rework run is the real worker's and finishes the episode: it re-enters at
      //         `script` (never the investigation the stale run had already completed).
      await queue.release();
      await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Done', {
        timeout: 150_000,
      });
      const finished = await readEpisode(request, ep3.id);
      expect(finished.status).toBe('done');
      expect(finished.activeRunId).toBe(reworkRun);
      const tasks = await stepTasks(reworkRun);
      expect(tasks[0]).toBe('episode.script.script');
      expect(tasks).not.toContain('episode.investigation.fact-sheet');
      expect(tasks).toContain('episode.assembly.video');
    } finally {
      await queue.release();
    }
  }
});
