import pg from 'pg';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { ChannelsApi } from './support/api.js';
import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  countMoves,
  createMove,
  moveBody,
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
 * Counts runs naming only this journey's own move/version IDs, so rows left in the slot's shared
 * DB/Redis by earlier journeys cannot interfere with proving a pull created nothing.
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
 * Journey 1 (`REQ-playbook-013`, `REQ-playbook-ui-001`, `REQ-playbook-ui-002`, `P3-R2`):
 * Global Playbook navigation without a channel, empty state, populated Studio desk `ClickableCard`
 * without counts or rejected-only moves, `Test scene need` modal pull with `Move matched` toast
 * and focused `Matched move` banner, and `Open move` navigation without breadcrumbs or back button.
 */
test('[REQ-playbook-013.S2] [REQ-playbook-013.S1] [REQ-playbook-005.S1] [REQ-playbook-ui-001.S1] [REQ-playbook-ui-001.S3] [REQ-playbook-ui-001.S4] [REQ-playbook-ui-001.S6] [REQ-playbook-ui-002.S1] the owner browses the shared playbook without a channel and pulls a matching approved move via Test scene need', async ({
  page,
  request,
}) => {
  const api = new ChannelsApi(request, e2eSlot().apiUrl);
  await api.removeAll();
  await resetPlaybook();

  // ---- 1. Top-level Playbook link works with no channel selected while Series stays disabled.
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  await expect(nav.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  const playbookNav = nav.getByRole(UI.playbookNav.role, { name: UI.playbookNav.name });
  await expect(playbookNav).not.toHaveAttribute('aria-disabled', 'true');
  await playbookNav.click();

  await expect(page).toHaveURL(/\/playbook$/);
  await expect(page).toHaveTitle('Playbook — All-in-One Studio');
  await expect(
    page.getByRole(UI.playbookHeading.role, { level: 1, name: UI.playbookHeading.name }),
  ).toBeVisible();

  const emptyState = page.getByTestId(TID.playbookEmptyState);
  await expect(emptyState).toBeVisible();
  await expect(emptyState.getByText('No moves yet', { exact: true })).toBeVisible();
  await expect(page.getByLabel(UI.sceneNeedIntentInput.name)).toHaveCount(0);

  // ---- 2. Seed approved "Number Lands" v1 and a rejected-only move via real API.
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

  // ---- 3. Approved move renders as a Studio desk ClickableCard; rejected-only is omitted.
  const cards = page.getByTestId(TID.playbookMoveCard);
  await expect(cards).toHaveCount(1);
  const card = cards.first();
  await expect(card).toContainText('Number Lands');
  await expect(card).toContainText('number-lands');
  await expect(card).toContainText('v1');
  await expect(card.getByTestId(TID.entityStatusBadge)).toHaveText('Approved');
  await expect(card.getByTestId(TID.categoryText).first()).toBeVisible();
  await expect(card).toContainText(/magnitude/i);
  await expect(page.getByText('Rejected Demo')).toHaveCount(0);
  await expect(page.getByText(/\d+\s+slots/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Inspect' })).toHaveCount(0);

  // ---- 4. Open Test scene need modal and submit a matching need -> pulled outcome (P3-R2).
  await page
    .getByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name })
    .first()
    .click();
  const modal = page.getByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name });
  await expect(modal).toBeVisible();

  await modal
    .getByRole(UI.sceneNeedIntentInput.role, { name: UI.sceneNeedIntentInput.name })
    .fill('Land one defining figure cleanly');
  await modal
    .getByRole(UI.sceneNeedFeelInput.role, { name: UI.sceneNeedFeelInput.name })
    .fill('impact');
  await modal
    .getByRole(UI.sceneNeedSubmitButton.role, { name: UI.sceneNeedSubmitButton.name })
    .click();

  await expect(modal).toBeHidden();
  await expect(toast(page, 'Move matched')).toBeVisible();

  const banner = page.getByRole(UI.sceneNeedMatchBanner.role, {
    name: UI.sceneNeedMatchBanner.name,
  });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Number Lands');
  await expect(banner).toContainText('v1');
  await expect(banner).toContainText('default');

  // A pull creates nothing and enqueues nothing for this journey's IDs.
  expect(await countMoves()).toBe(movesBefore);
  expect(await countOwnRuns(ownMoveIds, ownVersionIds)).toBe(runsBefore);

  // ---- 5. Open move navigates to detail; Playbook nav stays active with no breadcrumbs/back btn.
  await banner
    .getByRole(UI.openMatchedMoveButton.role, { name: UI.openMatchedMoveButton.name })
    .click();
  await expect(page).toHaveURL(new RegExp(`/playbook/${approved.move.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Number Lands' })).toBeVisible();
  await expect(playbookNav).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Back to Playbook/i })).toHaveCount(0);
});

test('[REQ-playbook-ui-001.S2] header channel switcher works on Playbook without filtering and navigates to /channels/$channelId', async ({
  page,
  request,
}) => {
  const api = new ChannelsApi(request, e2eSlot().apiUrl);
  await api.removeAll();
  await resetPlaybook();

  const first = await api.create({
    name: 'Alpha channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });
  const second = await api.create({
    name: 'Beta channel',
    niche: 'custom',
    language: 'English',
    description: '',
  });

  await createMove(request, moveBody({ key: 'number-lands', name: 'Number Lands' }));
  await createMove(
    request,
    moveBody({ key: 'mechanism-flow', name: 'Mechanism Flow', evidenceTypes: ['mechanism'] }),
  );

  // Select Alpha channel, then open Playbook.
  await page.goto('/channels');
  const switcher = page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  await switcher.click();
  await page.getByRole('option', { name: first.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${first.id}$`));

  await page
    .getByRole('navigation', { name: 'Primary navigation' })
    .getByRole(UI.playbookNav.role, { name: UI.playbookNav.name })
    .click();
  await expect(page).toHaveURL(/\/playbook$/);
  await expect(page.getByTestId(TID.playbookMoveCard)).toHaveCount(2);

  // P3-R1: picking Beta channel from Playbook navigates to /channels/<beta>.
  await switcher.click();
  await page.getByRole('option', { name: second.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}$`));
});

test('[REQ-playbook-ui-002.S2] unmatched scene need closes modal, toasts Move created, and navigates to the new move', async ({
  page,
}) => {
  await resetPlaybook();
  await page.goto('/playbook');
  await expect(page.getByTestId(TID.playbookEmptyState)).toBeVisible();

  await page
    .getByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name })
    .first()
    .click();
  const modal = page.getByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name });
  await expect(modal).toBeVisible();

  await modal
    .getByRole(UI.sceneNeedIntentInput.role, { name: UI.sceneNeedIntentInput.name })
    .fill('Trace how cash flows through subsidiaries');
  await modal
    .getByRole(UI.sceneNeedFeelInput.role, { name: UI.sceneNeedFeelInput.name })
    .fill('clarity');
  await modal
    .getByRole(UI.sceneNeedEvidenceSelect.role, { name: UI.sceneNeedEvidenceSelect.name })
    .click();
  await page.getByRole('option', { name: 'Mechanism' }).click();

  await modal.getByRole(UI.sceneNeedMaterialOption('figure').role, { name: 'figure' }).uncheck();
  await modal.getByRole(UI.sceneNeedMaterialOption('series').role, { name: 'series' }).check();
  await modal.getByRole(UI.sceneNeedMaterialOption('phrase').role, { name: 'phrase' }).check();

  await modal
    .getByRole(UI.sceneNeedSubmitButton.role, { name: UI.sceneNeedSubmitButton.name })
    .click();

  await expect(modal).toBeHidden();
  await expect(toast(page, 'Move created')).toBeVisible();
  await expect(page).toHaveURL(/\/playbook\/[^/]+$/);
});

test('[REQ-playbook-ui-001.S5] [REQ-playbook-ui-002.S5] 12-move list bounds with Show more/Show less and dirty modal confirms on Escape', async ({
  page,
  request,
}) => {
  await resetPlaybook();
  const moveNames = [
    'Number Lands',
    'Mechanism Flow',
    'Context Frame',
    'Margin Bridge',
    'Revenue Shift',
    'Debt Wall',
    'Cash Cycle',
    'Gross Compare',
    'Owner Tree',
    'Footnote Call',
    'Share Curve',
    'Capex Pulse',
  ];
  for (let i = 0; i < moveNames.length; i += 1) {
    await createMove(
      request,
      moveBody({
        key: `bound-move-${i + 1}`,
        name: moveNames[i]!,
      }),
    );
  }

  await page.goto('/playbook');
  const cards = page.getByTestId(TID.playbookMoveCard);
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeLessThan(moveNames.length);

  await page.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name, exact: true }).click();
  await expect(cards).toHaveCount(moveNames.length);

  await page.getByRole(UI.showLessButton.role, { name: UI.showLessButton.name, exact: true }).click();
  expect(await cards.count()).toBeLessThan(moveNames.length);

  // Dirty close confirms in place and preserves draft on Keep editing.
  await page
    .getByRole(UI.testSceneNeedButton.role, { name: UI.testSceneNeedButton.name })
    .first()
    .click();
  const modal = page.getByRole(UI.sceneNeedModal.role, { name: UI.sceneNeedModal.name });
  const intentInput = modal.getByRole(UI.sceneNeedIntentInput.role, {
    name: UI.sceneNeedIntentInput.name,
  });
  await intentInput.fill('Unsaved scene need draft');

  await page.keyboard.press('Escape');
  await expect(
    modal.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
  ).toBeVisible();
  await modal.getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }).click();
  await expect(intentInput).toHaveValue('Unsaved scene need draft');

  await page.keyboard.press('Escape');
  await modal
    .getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name })
    .click();
  await expect(modal).toBeHidden();
});
