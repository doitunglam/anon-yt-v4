import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  activityZone,
  apiUrl,
  applyWorkerHoldWrite,
  applyWorkerOutputWrite,
  cancelButton,
  editFieldsButton,
  editFieldsModal,
  eventTypes,
  openEpisode,
  outputCard,
  patchEpisode,
  produceButton,
  readEpisode,
  reworkStepButton,
  reworkStepModal,
  runStatus,
  seedApprovedSeries,
  seedOutput,
  seedRun,
  seedStepStates,
  statusBadge,
  stepCard,
  stepTasks,
  toastMessage,
  toastPattern,
} from './support/video.js';

/**
 * Journey 5 (`specs/changes/video/test-list.md` TL-V020): owner cancel and rework win over
 * in-flight worker writes, stale tab Approve loses with `CONFLICT` and re-reads server state, and
 * episode custom fields edit in `Edit fields` `EditorModal` with `RULE-dialog-save` + `P2-R8`.
 */
test('[REQ-video-011.S1] [REQ-video-011.S2] [REQ-video-018.S5] [REQ-video-ui-008.S2] the owner cancel and rework win over in-flight worker writes, stale tab loses Approve with CONFLICT, and episode custom fields persist cleanly', async ({
  context,
  page: tabA,
  request,
}) => {
  test.setTimeout(240_000);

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

  // Seed episode-level custom fields on the `gated` channel (`P4-R5`)
  const chRes = await request.get(`${apiUrl()}/channels/${gated.channel.id}`);
  const chData = (await chRes.json()) as { fieldDefinitions?: Array<{ level: string }> };
  const putFields = await request.put(`${apiUrl()}/channels/${gated.channel.id}/fields/episode`, {
    data: {
      channelId: gated.channel.id,
      level: 'episode',
      definitions: [
        {
          label: 'Hook Angle',
          kind: 'text',
          filledBy: 'ai',
          instruction: 'Opening narrative angle.',
          givenTo: [],
        },
        {
          label: 'Key Tickers',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Primary tickers.',
          givenTo: [],
        },
      ],
      baseDefinitions: (chData.fieldDefinitions ?? []).filter((d) => d.level === 'episode'),
    },
  });
  expect(putFields.ok(), await putFields.text()).toBe(true);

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

  {
    await openEpisode(tabA, ep1!.id, ep1!.title);
    await expect(statusBadge(tabA)).toHaveText('Producing');
    await expect(activityZone(tabA)).toBeVisible();
    await expect(stepCard(tabA, 'script')).toContainText('Running');

    // ---- 1b. Episode custom fields edit (`Edit fields` modal stays open clean, `P2-R8` preserved)
    await editFieldsButton(tabA).click();
    const fieldsDialog = editFieldsModal(tabA);
    await expect(fieldsDialog).toBeVisible();
    await fieldsDialog
      .getByRole(UI.attributeValueInput('Key Tickers').role, {
        name: UI.attributeValueInput('Key Tickers').name,
      })
      .fill('NVDA');
    await fieldsDialog
      .getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name })
      .click();
    await expect(fieldsDialog.getByText('Episode fields saved')).toBeVisible();
    await expect(fieldsDialog.getByText('No changes')).toBeVisible();
    await expect(
      fieldsDialog.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    ).toBeDisabled();
    await tabA.keyboard.press('Escape');
    await expect(editFieldsModal(tabA)).toHaveCount(0);
    await expect(tabA.getByTestId(TID.profileFieldItem).filter({ hasText: 'NVDA' })).toBeVisible();

    // ---- 2. Cancel while running
    await cancelButton(tabA).click();
    await expect(toastMessage(tabA, 'Episode cancelled')).toBeVisible();
    await expect(statusBadge(tabA)).toHaveText('Cancelled');
    await expect(cancelButton(tabA)).toHaveCount(0);
    await expect(produceButton(tabA)).toBeEnabled();
    expect((await readEpisode(request, ep1!.id)).status).toBe('cancelled');

    // ---- 3. Worker's in-flight CAS writes are refused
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
    await expect(statusBadge(tabA)).toHaveText('Cancelled');
    await expect(tabA.getByTestId(TID.profileFieldItem).filter({ hasText: 'NVDA' })).toBeVisible();
    const afterWorker = await readEpisode(request, ep1!.id);
    expect(afterWorker.status).toBe('cancelled');
    expect(afterWorker.steps.find((step) => step.step === 'script')!.outputs).toEqual([]);
    const run1Events = await eventTypes(run1);
    expect(run1Events.at(-1)).toBe('cancelled');
    expect(run1Events).not.toContain('failed');
    expect(run1Events.filter((type) => type === 'cancelled')).toHaveLength(1);
    expect(await runStatus(run1)).toBe('cancelled');

    // ---- 4. `ep_2` open in two tabs; tabA cancels, tabB's stale Approve gets CONFLICT and refreshes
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
    await expect(statusBadge(tabA)).toHaveText('Waiting for review');
    await expect(
      outputCard(tabA, 'investigation', 'Research').getByRole(UI.approveOutputButton.role, {
        name: UI.approveOutputButton.name,
      }),
    ).toBeEnabled();

    const tabB = await context.newPage();
    await openEpisode(tabB, ep2!.id, ep2!.title);
    await expect(statusBadge(tabB)).toHaveText('Waiting for review');

    await cancelButton(tabA).click();
    await expect(toastMessage(tabA, 'Episode cancelled')).toBeVisible();
    await expect(statusBadge(tabA)).toHaveText('Cancelled');

    // ---- 5. `tabB` is stale.
    const staleApprove = outputCard(tabB, 'investigation', 'Research').getByRole(
      UI.approveOutputButton.role,
      { name: UI.approveOutputButton.name },
    );
    await expect(staleApprove).toBeEnabled();
    await staleApprove.click();
    await expect(toastPattern(tabB, /^Could not approve output:/)).toBeVisible();
    await expect(statusBadge(tabB)).toHaveText('Cancelled');
    await expect(
      outputCard(tabB, 'investigation', 'Research').getByRole(UI.approveOutputButton.role, {
        name: UI.approveOutputButton.name,
      }),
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

    // ---- 6. Rework racing a stale resume via `Rework step` modal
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
    await expect(statusBadge(tabA)).toHaveText('Waiting for review');
    await expect(reworkStepButton(tabA, 'Script')).toBeVisible();

    const queue = await holdPlanQueue();
    try {
      await reworkStepButton(tabA, 'Script').click();
      const modal = reworkStepModal(tabA);
      await modal
        .getByRole(UI.reworkNotesInput.role, { name: UI.reworkNotesInput.name })
        .fill('Tighter opening');
      const reworked = tabA.waitForResponse(
        (response) =>
          response.url().endsWith(`/episodes/${ep3.id}/steps/script/rework`) &&
          response.request().method() === 'POST',
      );
      await modal
        .getByRole(UI.startEpisodeReworkButton.role, { name: UI.startEpisodeReworkButton.name })
        .click();
      expect((await reworked).status()).toBe(200);
      await expect(modal).toHaveCount(0);
      await expect(toastMessage(tabA, 'Rework started')).toBeVisible();

      const afterRework = await readEpisode(request, ep3.id);
      const reworkRun = afterRework.activeRunId!;
      expect(reworkRun).not.toBe(run3);
      expect(afterRework.status).toBe('waiting');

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

      await queue.release();
      await expect(statusBadge(tabA)).toHaveText('Done', { timeout: 150_000 });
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
