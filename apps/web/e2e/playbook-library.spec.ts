import pg from 'pg';
import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  countMoves,
  createMove,
  moveBody,
  moveCard,
  resetPlaybook,
  toast,
  updateVersion,
} from './support/playbook.js';
import { expect, test } from './support/fixtures.js';
import { e2eSlot } from './support/stack.js';

/** The move or version one run's prompt names (`playbook-move:<key-or-id>:v<n>`). */
function playbookRunTarget(prompt: string): { kind: 'move' | 'retry'; id: string } | null {
  const retry = /^playbook-move:retry:([^:]+):v\d+:\d+$/.exec(prompt);
  if (retry) {
    return { kind: 'retry', id: retry[1]! };
  }
  const start = /^playbook-move:([^:]+):v\d+$/.exec(prompt);
  return start ? { kind: 'move', id: start[1]! } : null;
}

/**
 * How many runs name exactly one of `moveIds` / `versionIds` — this journey's own rows, never a
 * global `count(*) FROM runs`.
 *
 * The journey proves a pull creates nothing and enqueues nothing, which is a statement about the
 * moves it seeded. A global count cannot carry it in this slot:
 *
 * - every journey of a run shares one throwaway database, so runs an earlier journey left behind
 *   (a `series-plan:*` run, another Playbook journey's build) sit in `runs` next to this library's;
 * - the job queue lives in the slot's shared Redis, so a job another journey — or an earlier suite —
 *   left waiting is drained by the worker while this journey runs, and the worker's `ensureRunRow`
 *   writes a run row into the current database: a run this library never asked for.
 *
 * Either one made the global count depend on which journey ran first and how fast it settled, which
 * is the flake. The move and version ids are minted per test (and `resetPlaybook()` leaves no other
 * rows in the library), so nothing else can write a run for them: counting only runs that name them
 * keeps the assertion exactly about this pull. A pull that created a move or a version, or enqueued
 * a job for one — including a job for the version it pulled — is still caught, because such a run's
 * prompt names the id this journey holds.
 */
async function countOwnRuns(moveIds: string[], versionIds: string[]): Promise<number> {
  const client = new pg.Client({ connectionString: e2eSlot().databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ prompt: string }>(
      "SELECT prompt FROM runs WHERE prompt LIKE 'playbook-move:%'",
    );
    const moves = new Set(moveIds);
    const versions = new Set(versionIds);
    return result.rows.filter((row) => {
      const target = playbookRunTarget(row.prompt);
      if (!target) return false;
      return target.kind === 'retry' ? versions.has(target.id) : moves.has(target.id);
    }).length;
  } finally {
    await client.end();
  }
}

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
  const ownMoveIds = [approved.move.id, rejectedOnly.move.id];
  const ownVersionIds = [approvedVersionId, rejectedOnly.move.versions[0]!.id];
  const runsBefore = await countOwnRuns(ownMoveIds, ownVersionIds);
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

  // A pull creates nothing and enqueues nothing for anything this library holds: no move, no
  // version, no run — counting only runs that name this journey's own ids, so a job another
  // journey left in the slot's shared Redis cannot decide the answer.
  expect(await countMoves()).toBe(movesBefore);
  expect(await countOwnRuns(ownMoveIds, ownVersionIds)).toBe(runsBefore);

  // ---- 5. Open Move follows the pulled move to its detail page.
  await page.getByRole('button', { name: 'Open Move' }).click();
  await expect(page).toHaveURL(new RegExp(`/playbook/${approved.move.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Number Lands' })).toBeVisible();
});
