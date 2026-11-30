import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  apiUrl,
  checklist,
  createMove,
  expectBuildStatus,
  listMoveUses,
  moveBody,
  moveUses,
  openMove,
  panel,
  preview,
  readVersion,
  resetPlaybook,
  statusBadge,
  toast,
  updateVersion,
  versionSwitcher,
} from './support/playbook.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 3 (specs/changes/playbook/test-plan.md §2): an approved move's detail page renders its
 * Remotion preview from the version's own data, records a cut use pinned to that version, and a
 * revision creates a clean next version without touching the approved one.
 *
 * The approved v1 is seeded as a build leaves it (approved + ready, a filled sample and a passing
 * review run) because the deterministic builder's own pause needs an owner approval this journey is
 * not about; the Move Use, the Revise and the v2 build are all real API/worker round trips.
 */
test('[REQ-playbook-015.S2] [REQ-playbook-004.S1] [REQ-playbook-003.S1] [REQ-playbook-014.S3] the owner previews an approved move, records a cut use pinned to v1, and revises it into a clean v2', async ({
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
  await expectBuildStatus(page, 'Ready');
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  // ---- 1. Move Uses (v1) starts empty, and the preview renders the version's own data.
  await expect(moveUses(page).getByRole('heading', { name: 'Move Uses (v1)' })).toBeVisible();
  await expect(moveUses(page).getByText('No cut uses it yet.')).toBeVisible();
  await expect(
    preview(page).getByText(/Data-driven composition at 30 fps \(\d+ frames\)/),
  ).toBeVisible();
  await expect(preview(page).locator('[data-beat="land"]')).toBeVisible();
  await expect(preview(page).getByText('$4.2B')).toBeVisible();

  // ---- 2. Record a cut use for cut_09 in the compact variant; it appears without a reload.
  await moveUses(page).getByLabel('Cut Ref').fill('cut_09');
  await moveUses(page).getByLabel('Use Variant').selectOption('compact');
  await moveUses(page).getByRole('button', { name: 'Add Move Use' }).click();

  await expect(toast(page, 'Recorded move use for cut_09')).toBeVisible();
  await expect(moveUses(page).getByText('No cut uses it yet.')).toHaveCount(0);
  const recorded = moveUses(page).locator('li').filter({ hasText: 'cut_09' });
  await expect(recorded).toBeVisible();
  await expect(recorded.locator('.badge')).toHaveText('compact');

  const uses = await listMoveUses(request, v1Id);
  expect(uses).toHaveLength(1);
  expect(uses[0]).toMatchObject({ cutRef: 'cut_09', variant: 'compact', moveVersionId: v1Id });

  // ---- 3. The preview switches variant, then reads the recorded Move Use as its source.
  await preview(page).getByLabel('Variant').selectOption('compact');
  await expect(preview(page).getByText('Number Lands — compact')).toBeVisible();
  await preview(page)
    .getByLabel('Preview Source')
    .selectOption({ label: 'Move Use: cut_09 (compact)' });
  await expect(preview(page).getByText('Cut cut_09', { exact: false })).toBeVisible();
  await expect(preview(page).getByText('$4.2B')).toBeVisible();

  // ---- 4. Revise Move creates v2 (Proposed + Building) and builds it to Ready.
  //         The revise panel is its own section; only its form is inside it.
  const revisePanel = page.locator('section[aria-label="Revise Move"]');
  await revisePanel.getByLabel('Revision Notes').fill('Add tighter transition hold');
  await revisePanel.getByRole('button', { name: 'Revise Move' }).click();
  await expect(toast(page, 'Created revised version and started build')).toBeVisible();

  // The page selects the new version, which starts Proposed + Building and settles to Ready.
  await expect(versionSwitcher(page).getByRole('button', { name: 'v2' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Number Lands' })).toBeVisible();
  await expectBuildStatus(page, 'Building');
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
  await expect(checklist(page).getByText('Passed', { exact: true })).toBeVisible();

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
  await versionSwitcher(page).getByRole('button', { name: 'v1' }).click();
  await expect(statusBadge(page)).toHaveText('Approved');
  await expectBuildStatus(page, 'Ready');
  await expect(moveUses(page).getByRole('heading', { name: 'Move Uses (v1)' })).toBeVisible();
  await expect(moveUses(page).locator('li').filter({ hasText: 'cut_09' })).toBeVisible();

  const v1 = await readVersion(v1Id);
  expect(v1).toMatchObject({ status: 'approved', buildStatus: 'ready' });
  expect(v1!.retryCount).toBe(0);
  expect((await listMoveUses(request, v1Id)).map((use) => use.cutRef)).toEqual(['cut_09']);
  expect(await listMoveUses(request, v2Id)).toEqual([]);
  await expect(panel(page, 'Remotion Preview')).toBeVisible();
});
