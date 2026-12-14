import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  apiUrl,
  buildStatusBadge,
  checklist,
  createMove,
  expectBuildStatus,
  listMoveUses,
  moveBody,
  moveUses,
  openMove,
  preview,
  readVersion,
  resetPlaybook,
  selectVersion,
  statusBadge,
  toast,
  updateVersion,
  versionSwitcher,
} from './support/playbook.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 3 (specs/changes/playbook/test-plan.md §2 & REQ-playbook-ui-005..007):
 * An approved move's detail page renders its Remotion preview from the version's own data,
 * records a cut use via the Add move use modal pinned to that version, and a revision via the
 * Revise move modal creates a clean next version without touching the approved one.
 */
test('[REQ-playbook-015.S2] [REQ-playbook-004.S1] [REQ-playbook-003.S1] [REQ-playbook-014.S3] [REQ-playbook-ui-007.S1] [REQ-playbook-ui-007.S2] the owner previews an approved move, records a cut use pinned to v1, and revises it into a clean v2', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await resetPlaybook();

  const created = await createMove(request, moveBody());
  const moveId = created.move.id;
  const v1Id = created.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });

  await openMove(page, moveId, 'Number Lands');
  await expect(statusBadge(page)).toHaveText('Approved');
  // P3-R3: build status badge is shown only while status === 'proposed'
  await expect(buildStatusBadge(page)).toHaveCount(0);
  await expect(
    page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
  ).toHaveCount(0);

  // ---- 1. Move uses (v1) starts empty, and the preview renders the version's own data.
  await expect(
    moveUses(page).getByRole('heading', { name: 'Move uses' }),
  ).toBeVisible();
  await expect(moveUses(page).getByText(/No cut uses it yet/i)).toBeVisible();
  await expect(
    preview(page).getByText(/Data-driven composition at 30 fps/i),
  ).toHaveCount(0);
  await expect(preview(page).locator('[data-beat="land"]')).toBeVisible();
  await expect(preview(page).getByText('$4.2B')).toBeVisible();

  // ---- 2. Record a cut use for cut_09 in the compact variant via Add move use modal.
  await moveUses(page)
    .getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name })
    .click();
  const addUseDialog = page.getByRole(UI.addMoveUseModal.role, {
    name: UI.addMoveUseModal.name,
  });
  await addUseDialog
    .getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name })
    .fill('cut_09');
  await addUseDialog
    .getByRole(UI.moveUseVariantSelect.role, { name: UI.moveUseVariantSelect.name })
    .click();
  await page.getByRole('option', { name: 'compact' }).click();
  await addUseDialog
    .getByRole(UI.saveMoveUseButton.role, { name: UI.saveMoveUseButton.name })
    .click();

  await expect(toast(page, 'Move use created')).toBeVisible();
  await expect(moveUses(page).getByText(/No cut uses it yet/i)).toHaveCount(0);
  const recorded = moveUses(page).getByTestId(TID.moveUseRow).filter({ hasText: 'cut_09' });
  await expect(recorded).toBeVisible();
  await expect(recorded.getByText('compact')).toBeVisible();

  const uses = await listMoveUses(request, v1Id);
  expect(uses).toHaveLength(1);
  expect(uses[0]).toMatchObject({ cutRef: 'cut_09', variant: 'compact', moveVersionId: v1Id });

  // ---- 3. The preview switches variant, then reads the recorded Move Use as its source.
  await preview(page)
    .getByRole(UI.previewVariantSelect.role, { name: UI.previewVariantSelect.name })
    .click();
  await page.getByRole('option', { name: 'compact' }).click();
  await expect(preview(page).getByText('Number Lands — compact')).toBeVisible();
  await preview(page)
    .getByRole(UI.previewSourceSelect.role, { name: UI.previewSourceSelect.name })
    .click();
  await page.getByRole('option', { name: /cut_09/i }).click();
  await expect(preview(page).getByText('Cut cut_09', { exact: false })).toBeVisible();
  await expect(preview(page).getByText('$4.2B')).toBeVisible();

  // ---- 4. Revise move via modal creates v2 (Proposed + Building) and builds it to Ready.
  await page
    .getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name })
    .click();
  const reviseDialog = page.getByRole(UI.reviseMoveModal.role, {
    name: UI.reviseMoveModal.name,
  });
  await reviseDialog
    .getByRole(UI.reviseNotesInput.role, { name: UI.reviseNotesInput.name })
    .fill('Add tighter transition hold');
  await reviseDialog
    .getByRole(UI.startRevisionButton.role, { name: UI.startRevisionButton.name })
    .click();
  await expect(toast(page, 'Revision started')).toBeVisible();

  // The page selects the new version, which starts Proposed + Building and settles to Ready.
  await expect(versionSwitcher(page)).toHaveValue(/v2/i);
  await expect(page.getByRole('heading', { level: 1, name: 'Number Lands' })).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expectBuildStatus(page, 'Building');
  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
  await expect(checklist(page).getByText('Passed', { exact: true }).first()).toBeVisible();

  const detail = (await (
    await page.request.get(`${apiUrl()}/playbook/moves/${moveId}`)
  ).json()) as {
    versions: Array<{ id: string; versionNumber: number; status: string; buildStatus: string }>;
  };
  expect(detail.versions.map((version) => version.versionNumber)).toEqual([2, 1]);
  const v2Id = detail.versions[0]!.id;
  const revised = await readVersion(v2Id);
  expect(revised).toMatchObject({ versionNumber: 2, status: 'proposed', buildStatus: 'ready' });
  expect(revised!.retryCount).toBe(0);
  expect(revised!.failedTask).toBeNull();

  // ---- 5. Switching back to v1 confirms the approved version is untouched and cut_09 stays
  //         pinned to it.
  await selectVersion(page, 'v1 (Approved)');
  await expect(statusBadge(page)).toHaveText('Approved');
  await expect(buildStatusBadge(page)).toHaveCount(0);
  await expect(moveUses(page).getByTestId(TID.moveUseRow).filter({ hasText: 'cut_09' })).toBeVisible();

  const v1 = await readVersion(v1Id);
  expect(v1).toMatchObject({ status: 'approved', buildStatus: 'ready' });
  expect(v1!.retryCount).toBe(0);
  expect((await listMoveUses(request, v1Id)).map((use) => use.cutRef)).toEqual(['cut_09']);
  expect(await listMoveUses(request, v2Id)).toEqual([]);
  await expect(preview(page)).toBeVisible();
});
