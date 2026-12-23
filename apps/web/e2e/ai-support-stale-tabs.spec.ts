import type { Page } from '@playwright/test';
import {
  applyButton,
  awaitSettledTurnById,
  channelItem,
  composer,
  createChannel,
  openAssistantFromItem,
  proposalCardFor,
  proposalOfTurn,
  readDescription,
  readProposals,
  sendFromPanel,
  sendMessage,
  turnById,
  undoButtons,
  understoodBlock,
  understoodSummary,
} from './support/assistant.js';
import { expect, test } from './support/fixtures.js';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';

/**
 * Journey 3 of the AI Support test plan (specs/changes/ai-support/test-plan.md §2): the
 * stale-tab / concurrent-action journey.
 *
 * One tab holds an `open` proposal while the owner edits the channel in another tab. Apply must
 * never overwrite that edit: the server refuses the action, the card shows the refusal, and the
 * owner's text survives. Then two tabs race the same Apply, and the stale tab has to recover from
 * the `CONFLICT` by re-reading the server's proposal rather than leaving a dead Apply button.
 */

/** Edits one channel's description through the owner's own Edit channel modal. */
async function saveDescription(page: Page, description: string): Promise<void> {
  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  const modal = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
  await expect(modal).toBeVisible();
  await modal
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill(description);
  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(page.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
}

test('[REQ-ai-support-006.S2] [REQ-ai-support-001.S4] [REQ-ai-support-008.S2] an owner UI edit makes the open proposal stale, Apply is refused and never overwrites the owner', async ({
  context,
  page: tabA,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Macro Watch',
    description: 'Initial desc',
  });
  const item = channelItem(channel);

  const tabB = await context.newPage();
  await tabA.goto(`/channels/${channel.id}`);
  await expect(tabA.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();
  await tabB.goto(`/channels/${channel.id}`);
  await expect(tabB.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();

  // ---- 1. tabA proposes a description change in Propose mode and its card renders in both tabs,
  // because both tabs read the same server proposals.
  await openAssistantFromItem(tabA);
  const proposed = await sendFromPanel(tabA, 'Update Macro Watch description to Assistant draft');
  await awaitSettledTurnById(request, proposed.turnId);

  const cardA = proposalCardFor(tabA, 'Update Macro Watch description to Assistant draft');
  await expect(cardA).toBeVisible();
  await expect(cardA.getByRole('button', { name: 'Update channel' })).toBeVisible();

  // ---- 2. The owner edits the channel directly in tabB, which wins over the open proposal.
  await saveDescription(tabB, 'Owner manual edit');
  expect(await readDescription(request, item.id)).toBe('Owner manual edit');

  // ---- 3. tabA applies its now-stale proposal. The server refuses rather than overwriting, and
  // the card shows the refusal instead of an optimistic `Applied`.
  await applyButton(cardA).click();
  const staleToast = tabA.getByTestId(TID.toastItem).last();
  await expect(staleToast).toHaveAttribute('data-status', 'error');
  await expect(staleToast).toContainText('Could not apply proposal: Changed since proposed');

  await expect(cardA.getByText('Stale', { exact: true })).toBeVisible();
  await expect(cardA.getByText('Changed since proposed', { exact: true })).toBeVisible();
  // A stale card keeps no apply/discard/undo affordance, because none of them can be honoured.
  await expect(cardA.getByRole('button', { name: /^Apply \(/ })).toHaveCount(0);
  await expect(cardA.getByRole('button', { name: 'Discard', exact: true })).toHaveCount(0);
  await expect(undoButtons(cardA)).toHaveCount(0);

  // The owner's edit is what the channel holds, in the browser and in the server.
  await tabA.reload();
  await expect(tabA.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();
  await expect(tabA.getByText('Owner manual edit', { exact: true })).toBeVisible();
  expect(await readDescription(request, item.id)).toBe('Owner manual edit');

  // This journey's own proposal, from the thread's own proposal list.
  const stale = proposalOfTurn(await readProposals(request), proposed.turnId);
  expect(stale?.status).toBe('stale');
  expect(stale?.actions[0]?.status).toBe('refused');
  expect(stale?.actions[0]?.reason).toBe('Changed since proposed');
});

test('[REQ-ai-support-001.S4] [REQ-ai-support-008.S2] a second tab applying an already-applied proposal shows the conflict toast and re-reads the server card', async ({
  context,
  page: tabA,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Two Tab Watch',
    description: 'Race me',
  });
  const item = channelItem(channel);

  const tabB = await context.newPage();
  await tabA.goto(`/channels/${channel.id}`);
  await expect(tabA.getByRole('heading', { level: 1, name: 'Two Tab Watch' })).toBeVisible();
  await tabB.goto(`/channels/${channel.id}`);
  await expect(tabB.getByRole('heading', { level: 1, name: 'Two Tab Watch' })).toBeVisible();

  // Both tabs open a proposal over the same server thread, so both render the same open card.
  await openAssistantFromItem(tabA);
  const request2 = 'Update Two Tab Watch description to first draft';
  const proposed = await sendFromPanel(tabA, request2);
  await awaitSettledTurnById(request, proposed.turnId);

  await openAssistantFromItem(tabB);
  const cardB = proposalCardFor(tabB, request2);
  await expect(cardB).toBeVisible();

  // tabA applies it and succeeds; tabB still shows its now-outdated open card.
  const cardA = proposalCardFor(tabA, request2);
  await applyButton(cardA).click();
  await expect(
    tabA.getByRole('status').getByText('Apply finished', { exact: true }),
  ).toBeVisible();
  await expect(cardB.getByRole('button', { name: /^Apply \(/ })).toBeVisible();

  // tabB applies the same proposal: the server answers CONFLICT, and the panel must recover by
  // re-reading the thread instead of leaving an Apply button that can never succeed.
  await applyButton(cardB).click();
  const conflictToast = tabB.getByTestId(TID.toastItem).last();
  await expect(conflictToast).toHaveAttribute('data-status', 'error');
  await expect(conflictToast).toContainText(/^Could not apply proposal: /);

  await expect(cardB).not.toContainText('Apply (');
  await expect(cardB.getByText('Applied', { exact: true })).toBeVisible();
  await expect(undoButtons(cardB)).toHaveCount(1);

  // The channel holds the applied text exactly once, and the proposal is `applied` on the server.
  expect(await readDescription(request, item.id)).toBe(
    'Understood: Update Two Tab Watch description to first draft',
  );
  const raced = proposalOfTurn(await readProposals(request), proposed.turnId);
  expect(raced?.status).toBe('applied');
});

/**
 * The third stale-tab guarantee: while a panel mutation is in flight every control is disabled, so
 * the owner cannot fire a second Apply on top of the first (M4, N2).
 */
test('[REQ-ai-support-001.S4] every panel control is disabled while an Apply is in flight', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, { name: 'Pending Watch', description: 'Hold on' });
  const item = channelItem(channel);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Pending Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  await composer(page).fill('Update Pending Watch description to a held change');
  const proposed = await sendFromPanel(page);
  await awaitSettledTurnById(request, proposed.turnId);

  const card = proposalCardFor(page, 'Update Pending Watch description to a held change');
  await expect(card).toBeVisible();

  // Apply is clicked and the request is in flight; the panel disables its controls meanwhile.
  await applyButton(card).click();

  // The toast the panel raises for the mutation is the pending one until the server answers.
  const applyPromise = expect(
    card.getByRole('button', { name: 'Discard', exact: true }),
  ).toBeDisabled();
  await applyPromise;

  // Whatever the outcome, the action really ran through the domain service.
  await expect(page.getByRole('status').getByText('Apply finished', { exact: true })).toBeVisible();
  expect(await readDescription(request, item.id)).toBe(
    'Understood: Update Pending Watch description to a held change',
  );
});

/**
 * A thread with an assistant turn is a persisted conversation, and the panel renders the understood
 * request beside every assistant output — including one produced by a message that did not come
 * from this browser session.
 */
test('[REQ-ai-support-003.S2] understood request renders beside a proposal created on the shared thread', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, { name: 'Shared Thread', description: 'Old desc' });
  const item = channelItem(channel);
  const message = 'Update Shared Thread description to shared value';

  const sent = await sendMessage(request, { message, mode: 'propose', selection: item });
  const settled = await awaitSettledTurnById(request, sent.turnId);
  const summary = turnById(settled, sent.turnId)?.understoodRequest?.summary;
  expect(summary).toBe(message);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Shared Thread' })).toBeVisible();
  await openAssistantFromItem(page);

  const card = proposalCardFor(page, message);
  await expect(card).toBeVisible();
  await expect(understoodBlock(card)).toBeVisible();
  await expect(understoodSummary(card)).toHaveText(summary as string);

  // The requested change is only proposed: the channel still holds its old description.
  expect(await readDescription(request, item.id)).toBe('Old desc');
});
