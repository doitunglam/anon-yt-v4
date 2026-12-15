import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  activitySection,
  applyWorkerReadyWrite,
  buildStatusBadge,
  checklist,
  createMove,
  expectBuildStatus,
  insertVersion,
  liveSteps,
  moveBody,
  moveUses,
  openMove,
  preview,
  readVersion,
  resetPlaybook,
  runStatus,
  seedRun,
  selectVersion,
  statusBadge,
  storedEvents,
  toast,
  updateVersion,
} from './support/playbook.js';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 4 (specs/changes/playbook/test-plan.md §2): the stale-tab / concurrent journey.
 *
 * A reject lands while the worker is mid-step on a running build: the version goes Rejected + Idle,
 * the run is cancelled, and the in-flight worker write that follows is refused — the version stays
 * rejected. Then two tabs hold the same paused version; the first rejects it, and the second — which
 * has no stream to update it — loses its own action with CONFLICT, shows the error and re-reads the
 * server instead of keeping stale controls. Finally, switching from a building version to an
 * approved one clears the building version's live steps.
 *
 * The running build is seeded as a real in-flight run would be (a `building` version owning a
 * `running` run with its stored steps), because the deterministic builder finishes in about a second
 * and a wall clock is not a gate. What the journey proves is the production compare-and-set: the
 * reject commits, and the worker's own ready write afterwards updates 0 rows.
 */
test('[REQ-playbook-017.S8] [REQ-playbook-014.S4] a reject racing a running build step stays rejected, a stale tab loses with CONFLICT and re-reads, and a version switch clears live steps', async ({
  context,
  page: tabA,
  request,
}) => {
  test.setTimeout(120_000);
  await resetPlaybook();

  // ---- 1. Seed a version that is genuinely mid-build: v1 proposed + building on a running run.
  const racing = await createMove(request, moveBody());
  const racingMoveId = racing.move.id;
  const racingVersionId = racing.move.versions[0]!.id;
  const racingRunId = 'run_seeded_building';
  await seedRun(racingRunId, 'running', `playbook-move:${racing.move.key}:v1`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'playbook.move.draft' } },
    { type: 'step', payload: { node: 'playbook.move.measure' } },
  ]);
  await updateVersion(racingVersionId, {
    status: 'proposed',
    buildStatus: 'building',
    activeRunId: racingRunId,
    threadId: racingRunId,
    retryCount: 0,
    failedTask: null,
    failedError: null,
    reviewRun: null,
    sample: null,
  });

  await openMove(tabA, racingMoveId, 'Number Lands');
  await expect(statusBadge(tabA)).toHaveText('Proposed');
  await expectBuildStatus(tabA, 'Building');
  await expect(activitySection(tabA)).toBeVisible();
  await expect(tabA.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name })).toBeEnabled();

  // ---- 2. The owner rejects mid-build with in-place confirmation: Cancel sends nothing, Confirm reject cancels run.
  await tabA.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }).click();
  await expect(tabA.getByRole('dialog')).toHaveCount(0);
  await tabA.getByRole(UI.cancelRejectButton.role, { name: UI.cancelRejectButton.name }).click();
  await expect(statusBadge(tabA)).toHaveText('Proposed');

  await tabA.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }).click();
  await tabA.getByRole(UI.confirmRejectButton.role, { name: UI.confirmRejectButton.name }).click();
  await expect(toast(tabA, 'Version rejected')).toBeVisible();
  await expect(statusBadge(tabA)).toHaveText('Rejected');
  await expect(buildStatusBadge(tabA)).toHaveCount(0);
  await expect(tabA.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);
  await expect(tabA.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name })).toHaveCount(0);
  await expect(activitySection(tabA)).toHaveCount(0);

  expect(await readVersion(racingVersionId)).toMatchObject({
    status: 'rejected',
    buildStatus: 'idle',
  });
  expect(await runStatus(racingRunId)).toBe('cancelled');
  const racingEvents = await storedEvents(racingRunId);
  expect(racingEvents.at(-1)).toMatchObject({ type: 'cancelled' });
  expect(racingEvents.map((event) => event.type)).not.toContain('awaiting_approval');

  // ---- 3. The in-flight worker step finishes after the reject. Its own ready write is a
  //         compare-and-set on (active_run_id, proposed, building): it updates 0 rows, so the
  //         version is NEVER flipped back to Proposed + Ready.
  expect(await applyWorkerReadyWrite(racingVersionId, racingRunId, PASSED_REVIEW)).toBe(0);
  expect(await readVersion(racingVersionId)).toMatchObject({
    status: 'rejected',
    buildStatus: 'idle',
    reviewRun: null,
  });

  await tabA.reload();
  await expect(statusBadge(tabA)).toHaveText('Rejected');
  await expect(buildStatusBadge(tabA)).toHaveCount(0);

  // ---- 4. Two tabs on the same paused version. The first rejects it; the second has no stream
  //         (a paused version is not building), so it stays stale with its own Reject button.
  const paused = await createMove(
    request,
    moveBody({ key: 'number-lands-paused', name: 'Number Lands Paused' }),
  );
  const pausedVersionId = paused.move.versions[0]!.id;
  const pausedRunId = 'run_seeded_paused';
  await seedRun(pausedRunId, 'awaiting_approval', `playbook-move:${paused.move.key}:v1`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'playbook.move.draft' } },
    { type: 'step', payload: { node: 'playbook.move.measure' } },
    { type: 'step', payload: { node: 'playbook.move.review' } },
    { type: 'awaiting_approval', payload: { prompt: 'Approve playbook move version' } },
  ]);
  await updateVersion(pausedVersionId, {
    status: 'proposed',
    buildStatus: 'ready',
    activeRunId: pausedRunId,
    threadId: pausedRunId,
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
  });

  const staleTab = await context.newPage();
  await openMove(staleTab, paused.move.id, 'Number Lands Paused');
  await expect(statusBadge(staleTab)).toHaveText('Proposed');
  await expectBuildStatus(staleTab, 'Ready');
  await expect(staleTab.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name })).toBeEnabled();
  await expect(liveSteps(staleTab)).toHaveCount(0);

  await openMove(tabA, paused.move.id, 'Number Lands Paused');
  await expect(tabA.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name })).toBeEnabled();
  await tabA.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }).click();
  await tabA.getByRole(UI.confirmRejectButton.role, { name: UI.confirmRejectButton.name }).click();
  await expect(toast(tabA, 'Version rejected')).toBeVisible();
  await expect(statusBadge(tabA)).toHaveText('Rejected');
  expect(await readVersion(pausedVersionId)).toMatchObject({
    status: 'rejected',
    buildStatus: 'idle',
  });
  expect(await runStatus(pausedRunId)).toBe('cancelled');

  // The stale tab still shows Proposed + Ready and its Reject, because nothing updated it yet.
  await expect(statusBadge(staleTab)).toHaveText('Proposed');
  await expect(staleTab.getByRole('button', { name: 'Reject' })).toBeEnabled();

  // ---- 5. The stale action fails with CONFLICT: the error toast persists and the page re-reads
  //         the server, dropping the stale controls instead of keeping Proposed + Ready.
  await staleTab.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }).click();
  await staleTab.getByRole(UI.confirmRejectButton.role, { name: UI.confirmRejectButton.name }).click();
  await expect(toast(staleTab, /Failed to reject move version:/)).toBeVisible();
  await expect(staleTab.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'error');
  await expect(statusBadge(staleTab)).toHaveText('Rejected');
  await expect(buildStatusBadge(staleTab)).toHaveCount(0);
  await expect(staleTab.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name })).toHaveCount(0);
  await expect(staleTab.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);
  expect(await readVersion(pausedVersionId)).toMatchObject({
    status: 'rejected',
    buildStatus: 'idle',
  });
  await staleTab.close();

  // ---- 6. Version switch clears stale live steps: v1 approved, v2 building with live steps.
  const switching = await createMove(
    request,
    moveBody({ key: 'number-lands-switch', name: 'Number Lands Switch' }),
  );
  const v1Id = switching.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });
  const v2Id = 'mv_seeded_building_v2';
  await insertVersion({
    id: v2Id,
    moveId: switching.move.id,
    versionNumber: 2,
    intent: 'A revised figure landing.',
  });
  const v2RunId = 'run_seeded_building_v2';
  await seedRun(v2RunId, 'running', `playbook-move:${switching.move.key}:v2`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'playbook.move.draft' } },
    { type: 'step', payload: { node: 'playbook.move.measure' } },
  ]);
  await updateVersion(v2Id, {
    status: 'proposed',
    buildStatus: 'building',
    activeRunId: v2RunId,
    threadId: v2RunId,
  });

  await openMove(tabA, switching.move.id, 'Number Lands Switch');
  // The approved v1 is the active version, so select the building v2 explicitly.
  await selectVersion(tabA, 'v2 (Proposed)');
  await expect(statusBadge(tabA)).toHaveText('Proposed');
  await expectBuildStatus(tabA, 'Building');
  await expect(liveSteps(tabA).first()).toBeVisible({
    timeout: 20_000,
  });

  await selectVersion(tabA, 'v1 (Approved)');
  await expect(statusBadge(tabA)).toHaveText('Approved');
  await expect(buildStatusBadge(tabA)).toHaveCount(0);
  await expect(activitySection(tabA)).toHaveCount(0);
  await expect(moveUses(tabA).getByRole('heading', { name: 'Move uses' })).toBeVisible();
  expect(await readVersion(v2Id)).toMatchObject({ status: 'proposed', buildStatus: 'building' });
});

test('[REQ-playbook-ui-003.S2] version switcher updates Specification, Move checklist, Preview, and Move uses to v1 and clears v2 live SSE events', async ({
  page,
  request,
}) => {
  await resetPlaybook();
  const created = await createMove(request, moveBody({ useWhen: 'V1 guidance only.' }));
  const moveId = created.move.id;
  const v1Id = created.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });
  await openMove(page, created.move.id, 'Number Lands');
  await moveUses(page)
    .getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name })
    .click();
  const useDialog = page.getByRole(UI.addMoveUseModal.role, { name: UI.addMoveUseModal.name });
  await useDialog
    .getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name })
    .fill('cut_01');
  await useDialog
    .getByRole(UI.saveMoveUseButton.role, { name: UI.saveMoveUseButton.name })
    .click();
  await expect(toast(page, 'Move use created')).toBeVisible();

  const v2Id = 'mv_switch_v2';
  await insertVersion({
    id: v2Id,
    moveId,
    versionNumber: 2,
    intent: 'V2 revised intent.',
    slots: [{ name: 'v2_slot', material: 'figure', maxChars: 24, required: true }],
  });
  const v2RunId = 'run_switch_v2';
  await seedRun(v2RunId, 'running', `playbook-move:${created.move.key}:v2`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'playbook.move.draft' } },
  ]);
  await updateVersion(v2Id, {
    status: 'proposed',
    buildStatus: 'building',
    activeRunId: v2RunId,
    threadId: v2RunId,
    reviewRun: null,
    sample: null,
  });

  await page.reload();
  await selectVersion(page, 'v2 (Proposed)');
  await expect(liveSteps(page).filter({ hasText: 'playbook.move.draft' })).toHaveCount(1, {
    timeout: 15_000,
  });
  const spec = page.getByRole(UI.moveSpecSection.role, { name: UI.moveSpecSection.name });
  await expect(spec.getByText('v2_slot')).toBeVisible();

  await selectVersion(page, 'v1 (Approved)');
  await expect(activitySection(page)).toHaveCount(0);
  await expect(liveSteps(page)).toHaveCount(0);
  await expect(spec.getByText('value')).toBeVisible();
  await expect(checklist(page).getByText('Passed', { exact: true }).first()).toBeVisible();
  await expect(preview(page).getByText('$4.2B')).toBeVisible();
  await expect(moveUses(page).getByTestId(TID.moveUseRow).filter({ hasText: 'cut_01' })).toBeVisible();
});

test('[REQ-playbook-ui-003.S3] Reject confirms in place, Cancel sends zero requests, and Confirm reject calls rejectVersion once', async ({
  page,
  request,
}) => {
  await resetPlaybook();
  const created = await createMove(request, moveBody());
  const v1Id = created.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'proposed',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });

  let rejectCalls = 0;
  page.on('request', (req) => {
    if (req.url().endsWith(`/playbook/versions/${v1Id}/reject`) && req.method() === 'POST') {
      rejectCalls += 1;
    }
  });

  await openMove(page, created.move.id, 'Number Lands');
  await page.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole(UI.cancelRejectButton.role, { name: UI.cancelRejectButton.name }).click();
  expect(rejectCalls).toBe(0);
  await expect(statusBadge(page)).toHaveText('Proposed');

  await page.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }).click();
  await page.getByRole(UI.confirmRejectButton.role, { name: UI.confirmRejectButton.name }).click();
  await expect(toast(page, 'Version rejected')).toBeVisible();
  expect(rejectCalls).toBe(1);
  await expect(statusBadge(page)).toHaveText('Rejected');
});

test('[REQ-playbook-ui-004.S7] action error re-reads server state and confirmed action separates refresh failure', async ({
  page,
  request,
}) => {
  await resetPlaybook();
  const created = await createMove(request, moveBody());
  const moveId = created.move.id;
  const v1Id = created.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'proposed',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });

  await openMove(page, moveId, 'Number Lands');

  // Case B: Approve succeeds on server, follow-up getMove fails with "Network down"
  await page.route(`**/playbook/versions/${v1Id}/approve`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, runId: 'run_ok', status: 'proposed' }),
    });
  });
  await page.route(`**/playbook/moves/${moveId}`, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Network down' }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }).click();
  await expect(toast(page, 'Approval submitted')).toBeVisible();
  await expect(toast(page, /Refresh failed:.*Network down/i)).toBeVisible();

  // Case C: Approve fails with CONFLICT and follow-up getMove also fails with "Network down"
  await page.unroute(`**/playbook/versions/${v1Id}/approve`);
  await page.route(`**/playbook/versions/${v1Id}/approve`, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'CONFLICT', message: 'Already rejected' }),
    });
  });
  await page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }).click();
  await expect(toast(page, /Already rejected/i)).toBeVisible();
  await expect(toast(page, /Refresh failed:.*Network down/i).last()).toBeVisible();
});
