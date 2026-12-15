import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  apiUrl,
  buildStatusBadge,
  checklist,
  createMove,
  expectBuildStatus,
  insertVersion,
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

test('[REQ-playbook-ui-006.S1] [REQ-playbook-ui-006.S2] [REQ-playbook-ui-006.S3] [REQ-playbook-ui-006.S4] [REQ-playbook-ui-007.S3] specification, scoped checklist, flat move uses, and Revise move dirty-close/conflict hold', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await resetPlaybook();

  const slots = Array.from({ length: 6 }, (_, index) => ({
    name: `slot_${index + 1}`,
    material: 'figure' as const,
    maxChars: 40 + index * 5,
    required: index < 3,
  }));
  const beats = Array.from({ length: 6 }, (_, index) => ({
    name: `beat_${index + 1}`,
    anchor: 'subject-word' as const,
    timing: 'fast' as const,
    holdSec: 1 + index * 0.2,
  }));
  const longGuidance =
    'Use when a single defining figure anchors the beat and needs clear hierarchy across mobile and desktop viewports without wrapping controls. '.repeat(
      2,
    );
  const longNote =
    'Long review note verifying that click and Enter row expansion reveals the full text cleanly without introducing any inner scrollbar. '.repeat(
      3,
    );

  const created = await createMove(
    request,
    moveBody({
      slots,
      beats,
      useWhen: longGuidance,
      avoidWhen: longGuidance,
    }),
  );
  const moveId = created.move.id;
  const v1Id = created.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: {
      passed: true,
      rounds: [
        {
          round: 1,
          allPassed: true,
          checks: [{ criterion: 'Clear figure hierarchy', passed: true, note: longNote }],
        },
      ],
    },
    activeRunId: null,
  });

  const v2Id = 'mv_rejected_v2';
  await insertVersion({
    id: v2Id,
    moveId,
    versionNumber: 2,
    intent: 'Rejected alternative',
    slots,
    beats,
  });
  await updateVersion(v2Id, { status: 'rejected', buildStatus: 'idle', reviewRun: null });

  await openMove(page, moveId, 'Number Lands');

  // 1. REQ-playbook-ui-006.S1: bounded Slots & Beats disclosure without counts.
  const spec = page.getByRole(UI.moveSpecSection.role, { name: UI.moveSpecSection.name });
  await expect(spec.getByTestId(TID.moveSlotRow)).toHaveCount(4);
  await spec.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }).first().click();
  await expect(spec.getByTestId(TID.moveSlotRow)).toHaveCount(6);
  await spec.getByRole(UI.showLessButton.role, { name: UI.showLessButton.name }).first().click();
  await expect(spec.getByTestId(TID.moveSlotRow)).toHaveCount(4);

  // 2. REQ-playbook-ui-006.S2 & S4: hover opens nothing; Enter expands checklist row; switch to v2 shows No review run yet & hides Add move use.
  const checkSection = checklist(page);
  const checkToggle = checkSection.getByTestId(TID.moveRowToggle).first();
  await checkToggle.hover();
  await expect(page.getByTestId(TID.infoTipPopover)).toHaveCount(0);
  await checkToggle.focus();
  await page.keyboard.press('Enter');
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'false');

  await selectVersion(page, 'v2 (Rejected)');
  await expect(checkSection.getByText(/No review run yet/i)).toBeVisible();
  await expect(
    moveUses(page).getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
  ).toHaveCount(0);

  // 3. REQ-playbook-ui-007.S3: Revise move dirty close + server CONFLICT preserves draft.
  await selectVersion(page, 'v1 (Approved)');
  await page.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }).click();
  const reviseDialog = page.getByRole(UI.reviseMoveModal.role, { name: UI.reviseMoveModal.name });
  const notes = reviseDialog.getByRole(UI.reviseNotesInput.role, {
    name: UI.reviseNotesInput.name,
  });
  await notes.fill('Keep this draft');
  await page.keyboard.press('Escape');
  await reviseDialog
    .getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name })
    .click();
  await expect(notes).toHaveValue('Keep this draft');

  await page.route(`**/playbook/moves/${moveId}/revise`, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'CONFLICT', message: 'Move already has an active build' }),
    });
  });
  await reviseDialog
    .getByRole(UI.startRevisionButton.role, { name: UI.startRevisionButton.name })
    .click();
  await expect(toast(page, /Move already has an active build/i)).toBeVisible();
  await expect(notes).toHaveValue('Keep this draft');
});

test('[REQ-playbook-ui-003.S1] [REQ-playbook-ui-005.S1] [REQ-playbook-ui-005.S2] profile header, 30fps data-beat preview, and Variant/Preview source reset on version switch hold', async ({
  page,
  request,
}) => {
  await resetPlaybook();

  const approvedMove = await createMove(
    request,
    moveBody({
      beats: [
        { name: 'land', anchor: 'subject-word', timing: 'fast', holdSec: 1.5 },
        { name: 'settle', anchor: 'number-spoken', timing: 'moderate', holdSec: 1 },
      ],
    }),
  );
  const v1Id = approvedMove.move.versions[0]!.id;
  await updateVersion(v1Id, {
    status: 'approved',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });
  await openMove(page, approvedMove.move.id, 'Number Lands');
  await moveUses(page)
    .getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name })
    .click();
  const addUseDialog = page.getByRole(UI.addMoveUseModal.role, { name: UI.addMoveUseModal.name });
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

  const v2Id = 'mv_preview_v2';
  await insertVersion({
    id: v2Id,
    moveId: approvedMove.move.id,
    versionNumber: 2,
    intent: 'V2 preview test.',
  });
  await updateVersion(v2Id, { status: 'proposed', buildStatus: 'idle', reviewRun: null });

  const idleMove = await createMove(
    request,
    moveBody({ key: 'mechanism-flow', name: 'Mechanism Flow' }),
  );

  // Check proposed + idle move profile header (003.S1)
  await openMove(page, idleMove.move.id, 'Mechanism Flow');
  await expect(page.getByRole('heading', { level: 1, name: 'Mechanism Flow' })).toBeVisible();
  await expect(page.getByText('mechanism-flow')).toBeVisible();
  expect(await page.getByText('mechanism-flow').evaluate((el) => el.tagName)).toBe('CODE');
  await expect(page.getByTestId(TID.categoryText).first()).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expect(buildStatusBadge(page)).toHaveText('Idle');
  expect(
    await page
      .getByRole('button')
      .evaluateAll((buttons) => buttons.filter((b) => b.dataset.variant === 'filled').length),
  ).toBeLessThanOrEqual(1);

  // Check approved + ready move profile header (003.S1) & preview (005.S1, 005.S2)
  await openMove(page, approvedMove.move.id, 'Number Lands');
  await expect(page.getByRole('heading', { level: 1, name: 'Number Lands' })).toBeVisible();
  await expect(page.getByText('number-lands')).toBeVisible();
  expect(await page.getByText('number-lands').evaluate((el) => el.tagName)).toBe('CODE');
  await expect(statusBadge(page)).toHaveText('Approved');
  expect(
    await page
      .getByRole('button')
      .evaluateAll((buttons) => buttons.filter((b) => b.dataset.variant === 'filled').length),
  ).toBeLessThanOrEqual(1);

  await expect(preview(page).locator('[data-beat="land"]')).toBeVisible();
  await expect(preview(page).locator('[data-beat="settle"]')).toBeVisible();
  await expect(preview(page).getByText(/30fps/)).toBeVisible();
  await expect(preview(page).getByText(/Data-driven composition at 30 fps/i)).toHaveCount(0);

  await preview(page).getByRole(UI.previewVariantSelect.role, { name: UI.previewVariantSelect.name }).click();
  await page.getByRole('option', { name: 'compact' }).click();
  await expect(preview(page).getByText('Number Lands — compact')).toBeVisible();

  await preview(page).getByRole(UI.previewSourceSelect.role, { name: UI.previewSourceSelect.name }).click();
  await page.getByRole('option', { name: /cut_09/i }).click();
  await expect(preview(page).getByText('Cut cut_09', { exact: false })).toBeVisible();

  await selectVersion(page, 'v2 (Proposed)');
  await expect(
    preview(page).getByRole(UI.previewSourceSelect.role, { name: UI.previewSourceSelect.name }),
  ).toHaveValue('Version sample');
});
