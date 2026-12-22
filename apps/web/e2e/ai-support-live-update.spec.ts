import {
  applyButton,
  askAssistantButton,
  assistantReplyOf,
  awaitSettledTurnById,
  channelItem,
  composer,
  createChannel,
  discardButton,
  holdAssistantQueue,
  messagesOfTurn,
  openAssistantFromItem,
  proposeModeButton,
  proposalCardFor,
  readDescription,
  readProposal,
  readThread,
  recordAssistantWebSocket,
  sendFromPanel,
  sendMessage,
  turnById,
  undoButtons,
  understoodBlock,
  understoodSummary,
  yoloModeButton,
  type SentTurn,
} from './support/assistant.js';
import type { AssistantThreadDetail } from '@aio/contract';
import { expect, test } from './support/fixtures.js';

const REQUEST = 'Update Macro Watch description to focus on central bank liquidity';

/**
 * Journey 2 of the AI Support test plan (specs/changes/ai-support/test-plan.md §2): the live-update
 * journey.
 *
 * The owner sends one Propose-mode request, the assistant reply streams in over the single oRPC
 * WebSocket, the connection is dropped once mid-stream so the client has to reconnect from the last
 * `seq` it applied, and the finished turn shows "What it understood it was asked" beside both the
 * reply and the proposal card. Nothing is written to the channel while the proposal is `open`, and
 * Apply is the panel's only primary button until it runs.
 */
test('[REQ-ai-support-002.S1] [REQ-ai-support-002.S2] [REQ-ai-support-003.S2] [REQ-ai-support-005.S1] [REQ-ai-support-006.S1] [REQ-ai-support-008.S1] [REQ-ai-support-008.S2] the live reply streams over the oRPC WebSocket, resumes after a dropped connection, shows what it understood, and Apply commits the held actions', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, { name: 'Macro Watch', description: 'Old desc' });
  const item = channelItem(channel);

  // Observe the production client's WebSocket traffic before the panel can open one.
  const socket = await recordAssistantWebSocket(page);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  // The queue is held for the send until the connection is dropped, so this journey reads the turn
  // while it is still `queued` and the drop lands mid-stream without racing the worker. It is
  // released right after the drop, so the reconnected stream delivers the rest of the turn.
  // The release is idempotent, so `finally` is safe whether the journey got that far or not.
  const hold = await holdAssistantQueue();
  let sent: SentTurn;
  let queued: AssistantThreadDetail;
  try {
    // ---- 1. One Propose-mode send from the panel.
    await expect(proposeModeButton(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(yoloModeButton(page)).toHaveAttribute('aria-pressed', 'false');
    sent = await sendFromPanel(page, REQUEST);

    // The send is durably accepted before the worker answers: this journey's turn exists as
    // `queued` and its own owner message is the one it wrote. The thread is shared with the other
    // journeys, so the messages are read by this turn's id rather than from the whole thread.
    queued = await readThread(request);
    expect(turnById(queued, sent.turnId)?.status).toBe('queued');
    const ownMessages = messagesOfTurn(queued, sent.turnId);
    expect(ownMessages.map((message) => message.role)).toEqual(['owner']);
    expect(ownMessages[0]?.content).toBe(REQUEST);
    expect(queued.activeTurn?.id).toBe(sent.turnId);

    // ---- 2. The single oRPC WebSocket carries the live stream, and a dropped connection resumes
    // from the last applied `seq` instead of replaying from the start (M2, N2, N1). The panel opens
    // the socket as soon as its turn is active, so waiting for it never waits on the worker.
    await expect
      .poll(() => socket.calls.length, {
        message: 'the panel never opened the assistant stream',
        timeout: 25_000,
      })
      .toBeGreaterThan(0);
    expect(socket.sockets.length).toBeGreaterThan(0);
    expect(socket.sockets.every((url) => url.endsWith('/ws'))).toBe(true);

    const firstConnect = socket.calls[0];
    expect(firstConnect?.path).toContain('assistant.stream');
    expect(firstConnect?.input).not.toHaveProperty('afterSeq');

    // A client that has applied no event has no `seq` to resume from and rightly starts over, so the
    // drop waits for the first event to reach the page.
    await expect
      .poll(() => socket.deliveredSeqs.length, {
        message: 'the assistant stream delivered no event before the drop',
      })
      .toBeGreaterThan(0);

    // The drop lands while the turn is still active: the queue is released only once the browser
    // side of the socket is closed, so the reconnected stream (not the first one) delivers the rest.
    await socket.dropConnection();
  } finally {
    await hold.release();
  }

  // The client reconnects on its own, resuming from a `seq` it has already applied.
  await expect
    .poll(() => socket.calls.filter((call) => call.input.afterSeq !== undefined).length, {
      message: 'the panel never resumed the assistant stream with afterSeq',
      timeout: 25_000,
    })
    .toBeGreaterThan(0);
  const resume = socket.calls.find((call) => call.input.afterSeq !== undefined);
  expect(typeof resume?.input.afterSeq).toBe('number');
  expect(resume?.input.afterSeq as number).toBeGreaterThan(0);

  // ---- 3. The turn completes and the reply persists without duplicated text.
  const settled = await awaitSettledTurnById(request, sent.turnId);
  const ownTurn = turnById(settled, sent.turnId);
  expect(ownTurn?.status).toBe('completed');
  const ownReplies = messagesOfTurn(settled, sent.turnId).filter(
    (message) => message.role === 'assistant',
  );
  expect(ownReplies).toHaveLength(1);
  expect(ownReplies[0]?.content).toBe(`Understood: ${REQUEST}`);

  const expectedSummary = ownTurn?.understoodRequest?.summary;
  expect(expectedSummary).toBe(REQUEST);

  // The streamed reply is rendered once — a replayed delta never doubled the text. The panel shows
  // the whole shared history, so the count is read inside this journey's own card block instead.
  await expect(assistantReplyOf(page, REQUEST)).toHaveCount(1);

  // ---- 4. "What it understood it was asked" sits beside the reply and beside the proposal card.
  const replyArticle = assistantReplyOf(page, REQUEST);
  await expect(understoodBlock(replyArticle)).toBeVisible();
  await expect(understoodSummary(replyArticle)).toHaveText(expectedSummary as string);

  const card = proposalCardFor(page, REQUEST);
  await expect(card).toBeVisible();
  await expect(understoodBlock(card)).toBeVisible();
  await expect(understoodSummary(card)).toHaveText(expectedSummary as string);

  // The held quick-write carries a real before → after diff, and the channel is still untouched.
  await card.getByRole('button', { name: 'Update channel' }).click();
  await expect(card.getByText('Old desc', { exact: true })).toBeVisible();
  expect(await readDescription(request, item.id)).toBe('Old desc');

  const proposal = await readProposal(request, sent.proposalId as string);
  expect(proposal?.status).toBe('open');
  expect(proposal?.actions.map((action) => action.status)).toEqual(['held']);
  expect(proposal?.actions[0]?.diff).toEqual([
    { field: 'description', before: 'Old desc', after: `Understood: ${REQUEST}` },
  ]);

  // ---- 5. Apply is the sole primary action of an open card, and no Undo exists yet. The panel
  // renders the shared thread's older cards too, so "only primary" is read as it is specified —
  // per open card (`Apply` is the only primary in *its* card, REQ-ai-support-008 M1) — and this
  // journey's own card is the open one it just produced.
  await expect(applyButton(card)).toBeVisible();
  await expect(discardButton(card)).toBeVisible();
  await expect(undoButtons(card)).toHaveCount(0);
  await expect(applyButton(card)).toHaveCount(1);
  await expect(discardButton(card)).toHaveCount(1);

  // ---- 6. Apply runs the held actions through the domain service and commits the description.
  await applyButton(card).click();
  await expect(page.getByRole('status').getByText('Apply finished', { exact: true })).toBeVisible();

  await expect(card).not.toContainText('Apply (');
  await expect(undoButtons(card)).toHaveCount(1);
  expect(await readDescription(request, item.id)).toBe(`Understood: ${REQUEST}`);

  const applied = await readProposal(request, sent.proposalId as string);
  expect(applied?.status).toBe('applied');
  expect(applied?.actions[0]?.status).toBe('applied');
});

/**
 * REQ-ai-support-005.S1 proved from the server the panel reads: a Propose turn holds its actions in
 * one `open` proposal with a real `before → after` diff and leaves the channel untouched.
 *
 * This is the half of journey 2 that does not need the panel's own click, so it isolates the
 * question "did the turn actually hold the action?" from "can the owner open the panel?".
 */
test('[REQ-ai-support-005.S1] a Propose turn holds one open proposal with a real before-after diff and zero domain writes', async ({
  request,
}) => {
  const channel = await createChannel(request, { name: 'Macro Watch', description: 'Old desc' });
  const item = channelItem(channel);

  const sent = await sendMessage(request, { message: REQUEST, mode: 'propose', selection: item });
  expect(sent.proposalId ?? '').toMatch(/^prop_/);

  const settled = await awaitSettledTurnById(request, sent.turnId);
  expect(turnById(settled, sent.turnId)?.status).toBe('completed');

  // One `open` proposal holding the quick-write, with the exact field-level diff the owner sees.
  const proposal = await readProposal(request, sent.proposalId as string);
  expect(proposal?.status).toBe('open');
  expect(proposal?.actions).toHaveLength(1);
  expect(proposal?.actions[0]?.actionId).toBe('channel.update');
  expect(proposal?.actions[0]?.label).toBe('Update channel');
  expect(proposal?.actions[0]?.status).toBe('held');
  expect(proposal?.actions[0]?.diff).toEqual([
    { field: 'description', before: 'Old desc', after: `Understood: ${REQUEST}` },
  ]);
  expect(proposal?.understoodRequest.summary).toBe(REQUEST);

  // Zero domain writes while the proposal is open.
  expect(await readDescription(request, item.id)).toBe('Old desc');
});

/**
 * The live-update half that must hold when the reply is already on screen: reloading the thread
 * restores the persisted conversation instead of dropping it (M4). A reload is the owner's own
 * action, so nothing here waits on a clock.
 */
test('[REQ-ai-support-002.S1] [REQ-ai-support-003.S2] reloading the page restores the persisted assistant conversation and its understood request', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, { name: 'Reload Watch', description: 'Old desc' });
  const item = channelItem(channel);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Reload Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  await composer(page).fill(REQUEST);
  const sent = await sendFromPanel(page);
  const settled = await awaitSettledTurnById(request, sent.turnId);

  const expectedSummary = turnById(settled, sent.turnId)?.understoodRequest?.summary;
  expect(expectedSummary).toBe(REQUEST);

  await expect(assistantReplyOf(page, REQUEST)).toBeVisible();

  // A reload drops the in-memory stream state; the panel re-reads `getThread` and shows it all.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Reload Watch' })).toBeVisible();
  await askAssistantButton(page).click();

  const replyArticle = assistantReplyOf(page, REQUEST);
  await expect(replyArticle).toContainText(`Understood: ${REQUEST}`);
  await expect(understoodSummary(replyArticle)).toHaveText(expectedSummary as string);

  const card = proposalCardFor(page, REQUEST);
  await expect(card).toBeVisible();
  await expect(understoodSummary(card)).toHaveText(expectedSummary as string);
  expect(await readDescription(request, item.id)).toBe('Old desc');
});
