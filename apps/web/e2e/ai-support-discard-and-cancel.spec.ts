import {
  applyButton,
  assistantApiUrl,
  assistantPanel,
  awaitSettledTurn,
  cancelButton,
  channelItem,
  composer,
  createChannel,
  discardButton,
  lastTurn,
  openAssistantFromItem,
  proposalCard,
  readDescription,
  readThread,
  sendButton,
  sendMessage,
  undoButtons,
} from './support/assistant.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 4 of the AI Support test plan (specs/changes/ai-support/test-plan.md §2): Discard an open
 * proposal with zero domain writes, and cancel an in-flight turn.
 *
 * Discarding is proved from both sides: the card says `Discarded` and the channel still holds the
 * text it had before the proposal existed. Cancelling is proved by the server's turn status, not by
 * the spinner disappearing.
 */
test('[REQ-ai-support-005.S3] [REQ-ai-support-008.S2] discarding an open proposal leaves the channel untouched and the card says Discarded', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, { name: 'Discard Watch', description: 'Keep me' });
  const item = channelItem(channel);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Discard Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  await composer(page).fill('Update Discard Watch description to throwaway text');
  await sendButton(page).click();
  await awaitSettledTurn(request);

  const card = proposalCard(page, '1 changes');
  await expect(card).toBeVisible();
  await expect(applyButton(card)).toBeVisible();
  await expect(discardButton(card)).toBeVisible();
  // Nothing has been written yet: the proposal is virtual until the owner approves it.
  expect(await readDescription(request, item.id)).toBe('Keep me');

  // ---- Discard. The toast reports the outcome and the card carries the server's status.
  await discardButton(card).click();
  await expect(
    page.getByRole('status').getByText('Discarded', { exact: true }),
  ).toBeVisible();

  const discarded = proposalCard(page, 'Discarded');
  await expect(discarded).toBeVisible();
  await expect(discarded.getByText('Discarded', { exact: true })).toBeVisible();
  // No action can be taken on a discarded card, and Undo is never offered for it.
  await expect(discarded.getByRole('button', { name: /^Apply \(/ })).toHaveCount(0);
  await expect(discarded.getByRole('button', { name: 'Discard', exact: true })).toHaveCount(0);
  await expect(undoButtons(discarded)).toHaveCount(0);

  // ---- Zero domain writes: the channel is exactly what it was before the proposal.
  expect(await readDescription(request, item.id)).toBe('Keep me');

  const afterDiscard = await readThread(request);
  const discardedProposal = afterDiscard.proposals.find(
    (proposal) => proposal.id === lastTurn(afterDiscard)?.proposalId,
  );
  expect(discardedProposal?.status).toBe('discarded');
  expect(discardedProposal?.actions.map((action) => action.status)).toEqual(['discarded']);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Discard Watch' })).toBeVisible();
  await expect(page.getByLabel(/Channel description/i)).toHaveValue('Keep me');
});

/**
 * REQ-ai-support-005.S3 proved from the server: discarding an `open` proposal marks it and its child
 * actions `discarded` with zero domain writes, and a second discard is a `CONFLICT`.
 */
test('[REQ-ai-support-005.S3] discarding an open proposal marks it discarded with zero domain writes and refuses a second discard', async ({
  request,
}) => {
  const channel = await createChannel(request, { name: 'Discard Server', description: 'Keep me' });
  const item = channelItem(channel);

  const sent = await sendMessage(request, {
    message: 'Update Discard Server description to throwaway text',
    mode: 'propose',
    selection: item,
  });
  await awaitSettledTurn(request);
  expect(sent.proposalId ?? '').toMatch(/^prop_/);

  const discard = await request.post(
    `${assistantApiUrl()}/assistant/proposals/${sent.proposalId}/discard`,
    { data: { proposalId: sent.proposalId } },
  );
  expect(discard.status()).toBe(200);
  const body = (await discard.json()) as { proposal: { status: string; actions: Array<{ status: string }> } };
  expect(body.proposal.status).toBe('discarded');
  expect(body.proposal.actions.map((action) => action.status)).toEqual(['discarded']);

  // Zero domain writes, and a second discard of the same proposal is refused.
  expect(await readDescription(request, item.id)).toBe('Keep me');
  const second = await request.post(
    `${assistantApiUrl()}/assistant/proposals/${sent.proposalId}/discard`,
    { data: { proposalId: sent.proposalId } },
  );
  expect(second.status()).toBe(409);
});

test('[REQ-ai-support-002.S3] [REQ-ai-support-008.S2] cancelling an in-flight turn stops the stream, leaves no late deltas and unblocks the thread', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, { name: 'Cancel Watch', description: 'Cancel me' });
  const item = channelItem(channel);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Cancel Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  // Start a turn and cancel it while it is still the thread's active turn.
  await composer(page).fill('Update Cancel Watch description to cancelled text');
  await sendButton(page).click();
  await expect(cancelButton(page)).toBeVisible();

  const running = await readThread(request);
  const activeTurnId = running.activeTurn?.id;
  expect(activeTurnId ?? '').toMatch(/^turn_/);
  expect(['queued', 'running']).toContain(running.activeTurn?.status);

  await cancelButton(page).click();
  await expect(
    page.getByRole('status').getByText('Cancelled', { exact: true }),
  ).toBeVisible();

  // The server's turn is terminal `cancelled`, and the proposal never applied anything.
  const cancelled = await awaitSettledTurn(request);
  expect(lastTurn(cancelled)?.status).toBe('cancelled');
  expect(await readDescription(request, item.id)).toBe('Cancel me');

  // The streaming bar is gone: no Cancel button and no late deltas arrive afterwards.
  await expect(cancelButton(page)).toHaveCount(0);
  const replyAfterCancel = assistantPanel(page)
    .locator('.assistant-panel__message--assistant')
    .count();
  expect(await replyAfterCancel).toBe(0);

  // ---- The thread is unblocked: the next message is accepted and settles normally.
  await composer(page).fill('Update Cancel Watch description to accepted text');
  await sendButton(page).click();
  const after = await awaitSettledTurn(request);
  expect(lastTurn(after)?.status).toBe('completed');
  expect(after.messages.at(-1)?.role).toBe('assistant');

  // The cancelled turn stays cancelled; the new one is the completed turn.
  expect(after.turns.map((turn) => turn.status)).toEqual(['cancelled', 'completed']);

  // A second cancel of the same turn is refused with CONFLICT: the turn is already terminal.
  const second = await request.post(`${assistantApiUrl()}/assistant/turns/${activeTurnId}/cancel`, {
    data: { turnId: activeTurnId },
  });
  expect(second.status()).toBe(409);

  // And the cancellation wrote nothing to the domain: the channel holds the accepted text only.
  expect(await readDescription(request, item.id)).toBe('Cancel me');
});
