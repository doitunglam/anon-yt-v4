import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  applyWorkerReadyWrite,
  createMove,
  expectBuildStatus,
  insertVersion,
  moveBody,
  moveUses,
  openMove,
  readVersion,
  resetPlaybook,
  runStatus,
  seedRun,
  statusBadge,
  storedEvents,
  toast,
  updateVersion,
  versionSwitcher,
} from './support/playbook.js';
import { TID } from '../src/shared/ui/lib/test-ids.js';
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
  await expect(tabA.locator('section[aria-label="Live Build Steps"]')).toBeVisible();
  await expect(tabA.getByRole('button', { name: 'Reject' })).toBeEnabled();

  // ---- 2. The owner rejects mid-build: the version is rejected + idle, the run is cancelled.
  await tabA.getByRole('button', { name: 'Reject' }).click();
  await expect(toast(tabA, 'Move version rejected')).toBeVisible();
  await expect(statusBadge(tabA)).toHaveText('Rejected');
  await expectBuildStatus(tabA, 'Idle');
  await expect(tabA.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(tabA.getByRole('button', { name: 'Reject' })).toHaveCount(0);
  await expect(tabA.locator('section[aria-label="Build Failure"]')).toHaveCount(0);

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
  await expectBuildStatus(tabA, 'Idle');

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
  await expect(staleTab.getByRole('button', { name: 'Reject' })).toBeEnabled();
  await expect(staleTab.locator('section[aria-label="Live Build Steps"]')).toHaveCount(0);

  await openMove(tabA, paused.move.id, 'Number Lands Paused');
  await expect(tabA.getByRole('button', { name: 'Reject' })).toBeEnabled();
  await tabA.getByRole('button', { name: 'Reject' }).click();
  await expect(toast(tabA, 'Move version rejected')).toBeVisible();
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
  await staleTab.getByRole('button', { name: 'Reject' }).click();
  await expect(toast(staleTab, /Failed to reject move version:/)).toBeVisible();
  await expect(staleTab.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'error');
  await expect(statusBadge(staleTab)).toHaveText('Rejected');
  await expectBuildStatus(staleTab, 'Idle');
  await expect(staleTab.getByRole('button', { name: 'Reject' })).toHaveCount(0);
  await expect(staleTab.getByRole('button', { name: 'Approve' })).toHaveCount(0);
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
  await versionSwitcher(tabA).getByRole('button', { name: 'v2' }).click();
  await expect(statusBadge(tabA)).toHaveText('Proposed');
  await expectBuildStatus(tabA, 'Building');
  await expect(tabA.locator('section[aria-label="Live Build Steps"] li').first()).toBeVisible({
    timeout: 20_000,
  });

  await versionSwitcher(tabA).getByRole('button', { name: 'v1' }).click();
  await expect(statusBadge(tabA)).toHaveText('Approved');
  await expectBuildStatus(tabA, 'Ready');
  await expect(tabA.locator('section[aria-label="Live Build Steps"]')).toHaveCount(0);
  await expect(moveUses(tabA).getByRole('heading', { name: 'Move Uses (v1)' })).toBeVisible();
  expect(await readVersion(v2Id)).toMatchObject({ status: 'proposed', buildStatus: 'building' });
});
