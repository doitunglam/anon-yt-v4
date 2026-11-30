import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  countMoves,
  countRuns,
  createMove,
  moveBody,
  moveCard,
  resetPlaybook,
  toast,
  updateVersion,
} from './support/playbook.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 1 (specs/changes/playbook/test-plan.md §2): the shared Playbook is account-wide. The owner
 * reaches it from the top-level navigation with no channel selected, reads the empty state, then
 * browses the library — an approved move with its badges, a rejected-only move absent — and resolves
 * a scene need that pulls the approved move instead of creating anything.
 *
 * The two moves are seeded over the real API (and their version states set the way a build leaves
 * them); the pull is the real `playbook.resolveSceneNeed` against Postgres, so the assertion that
 * nothing was created or queued is the server's own state.
 */
test('[REQ-playbook-013.S2] [REQ-playbook-013.S1] [REQ-playbook-005.S1] the owner browses the shared playbook from primary navigation and pulls a matching approved move', async ({
  page,
  request,
}) => {
  await resetPlaybook();

  // ---- 1. The top-level Playbook link works with no channel context, and the library is empty.
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: 'Playbook' })
    .click();
  await expect(page).toHaveURL(/\/playbook$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Playbook' })).toBeVisible();
  await expect(
    page.getByText('No moves yet. Resolve a scene need above to create your first move.'),
  ).toBeVisible();

  // ---- 2. Seed the approved "Number Lands" v1 and a rejected-only move, through the real API.
  const approved = await createMove(request, moveBody());
  const approvedVersionId = approved.move.versions[0]!.id;
  await updateVersion(approvedVersionId, {
    status: 'approved',
    buildStatus: 'ready',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
    activeRunId: null,
  });
  const rejectedOnly = await createMove(
    request,
    moveBody({ key: 'rejected-demo', name: 'Rejected Demo', evidenceTypes: ['context'] }),
  );
  await updateVersion(rejectedOnly.move.versions[0]!.id, {
    status: 'rejected',
    buildStatus: 'idle',
    activeRunId: null,
  });
  const movesBefore = await countMoves();
  const runsBefore = await countRuns();
  expect(movesBefore).toBe(2);
  expect(runsBefore).toBe(0);

  await page.reload();

  // ---- 3. The approved move renders with its version, status and evidence badges; the
  //         rejected-only move is not in the library at all.
  const card = moveCard(page, 'Number Lands');
  await expect(card).toBeVisible();
  await expect(card.locator('.badge').filter({ hasText: /^v1$/ })).toBeVisible();
  await expect(card.locator('.badge').filter({ hasText: /^Approved$/ })).toBeVisible();
  await expect(card.locator('.badge').filter({ hasText: /^magnitude$/ })).toBeVisible();
  await expect(page.getByText('Rejected Demo')).toHaveCount(0);
  await expect(page.locator('.channel-card')).toHaveCount(1);

  // ---- 4. Resolve a scene need the approved card matches: the pending toast is immediate, the
  //         success toast follows, and the pulled banner names the move, its version and variant.
  await page.getByLabel('Intent').fill('Land one defining figure cleanly');
  await page.getByLabel('Feel').fill('impact');
  await page.getByLabel('Evidence').selectOption('magnitude');
  await page.getByRole('button', { name: 'Resolve Scene Need' }).click();

  await expect(toast(page, 'Scene need resolved')).toBeVisible();
  await expect(page.getByText('Pulled: Number Lands (v1, variant: default)')).toBeVisible();
  await expect(page.getByText(/^Created:/)).toHaveCount(0);

  // A pull creates nothing and enqueues nothing: the library and the run table are unchanged.
  expect(await countMoves()).toBe(movesBefore);
  expect(await countRuns()).toBe(runsBefore);

  // ---- 5. Open Move follows the pulled move to its detail page.
  await page.getByRole('button', { name: 'Open Move' }).click();
  await expect(page).toHaveURL(new RegExp(`/playbook/${approved.move.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Number Lands' })).toBeVisible();
});
