import {
  applyButton,
  assistantApiUrl,
  awaitSettledTurnById,
  cancelButton,
  channelItem,
  createChannel,
  discardButton,
  holdAssistantQueue,
  messagesOfTurn,
  openAssistantFromItem,
  proposalCardFor,
  proposalOfTurn,
  readDescription,
  readProposals,
  readThread,
  sendFromPanel,
  sendMessage,
  turnById,
  undoButtons,
} from './support/assistant.js';
import { expect, test } from './support/fixtures.js';
import { TID } from '../src/shared/ui/lib/test-ids.js';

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

  const request1 = 'Update Discard Watch description to throwaway text';
  const sent = await sendFromPanel(page, request1);
  await awaitSettledTurnById(request, sent.turnId);

  // This journey's own card: the panel renders the shared thread's earlier proposals too.
  const card = proposalCardFor(page, request1);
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

  const discarded = proposalCardFor(page, request1);
  await expect(discarded).toBeVisible();
  // The card's own heading says Discarded, and so does its single action row: both must show it.
  await expect(discarded.getByRole('heading', { name: 'Discarded', exact: true })).toBeVisible();
  await expect(discarded.getByTestId(TID.proposalActionStatus)).toHaveText('Discarded');
  // No action can be taken on a discarded card, and Undo is never offered for it.
  await expect(discarded.getByRole('button', { name: /^Apply \(/ })).toHaveCount(0);
  await expect(discarded.getByRole('button', { name: 'Discard', exact: true })).toHaveCount(0);
  await expect(undoButtons(discarded)).toHaveCount(0);

  // ---- Zero domain writes: the channel is exactly what it was before the proposal.
  expect(await readDescription(request, item.id)).toBe('Keep me');

  const discardedProposal = proposalOfTurn(await readProposals(request), sent.turnId);
  expect(discardedProposal?.status).toBe('discarded');
  expect(discardedProposal?.actions.map((action) => action.status)).toEqual(['discarded']);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Discard Watch' })).toBeVisible();
  await expect(page.getByText('Keep me', { exact: true })).toBeVisible();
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
  await awaitSettledTurnById(request, sent.turnId);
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

  // The queue is held only while the turn must stay `queued`: the panel shows Cancel while the turn
  // is still active, and the worker would otherwise finish it first. It is released before the next
  // message, which must run for real so the journey can prove the thread is unblocked.
  const hold = await holdAssistantQueue();
  try {
    await page.goto(`/channels/${channel.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Cancel Watch' })).toBeVisible();
    await openAssistantFromItem(page);

    // Start a turn and cancel it while it is still the thread's active turn.
    const cancelledTurn = await sendFromPanel(
      page,
      'Update Cancel Watch description to cancelled text',
    );
    await expect(cancelButton(page)).toBeVisible();

    const running = await readThread(request);
    expect(running.activeTurn?.id).toBe(cancelledTurn.turnId);
    expect(['queued', 'running']).toContain(running.activeTurn?.status);

    await cancelButton(page).click();
    await expect(
      page.getByRole('status').getByText('Cancelled', { exact: true }),
    ).toBeVisible();

    // The server's turn is terminal `cancelled`, and the proposal never applied anything.
    const cancelled = await awaitSettledTurnById(request, cancelledTurn.turnId);
    expect(turnById(cancelled, cancelledTurn.turnId)?.status).toBe('cancelled');
    expect(await readDescription(request, item.id)).toBe('Cancel me');

    // The streaming bar is gone: no Cancel button and no late deltas arrive afterwards.
    await expect(cancelButton(page)).toHaveCount(0);
    const replyAfterCancel = messagesOfTurn(cancelled, cancelledTurn.turnId).filter(
      (message) => message.role === 'assistant',
    );
    expect(replyAfterCancel).toEqual([]);

    // ---- The thread is unblocked: the next message is accepted and settles normally. The queue is
    // released first, so this turn is drained by the real worker instead of waiting behind the hold.
    await hold.release();

    const acceptedTurn = await sendFromPanel(
      page,
      'Update Cancel Watch description to accepted text',
    );
    const after = await awaitSettledTurnById(request, acceptedTurn.turnId);
    expect(turnById(after, acceptedTurn.turnId)?.status).toBe('completed');
    expect(messagesOfTurn(after, acceptedTurn.turnId).at(-1)?.role).toBe('assistant');

    // The cancelled turn stays cancelled; the new one is the completed turn.
    expect([
      turnById(after, cancelledTurn.turnId)?.status,
      turnById(after, acceptedTurn.turnId)?.status,
    ]).toEqual(['cancelled', 'completed']);

    // A second cancel of the same turn is refused with CONFLICT: the turn is already terminal.
    const second = await request.post(
      `${assistantApiUrl()}/assistant/turns/${cancelledTurn.turnId}/cancel`,
      { data: { turnId: cancelledTurn.turnId } },
    );
    expect(second.status()).toBe(409);

    // And the cancellation wrote nothing to the domain: the channel holds the accepted text only.
    expect(await readDescription(request, item.id)).toBe('Cancel me');
  } finally {
    await hold.release();
  }
});
