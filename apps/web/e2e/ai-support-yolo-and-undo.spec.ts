import {
  applyButton,
  awaitSettledTurnById,
  channelItem,
  createChannel,
  discardButton,
  openAssistantFromItem,
  proposeModeButton,
  proposalCardFor,
  proposalOfTurn,
  readDescription,
  readProposals,
  sendFromPanel,
  sendMessage,
  turnById,
  undoButtons,
  yoloModeButton,
} from './support/assistant.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 5 of the AI Support test plan (specs/changes/ai-support/test-plan.md §2): YOLO mode and
 * Undo.
 *
 * In YOLO the assistant acts immediately through the same domain service the owner's own form
 * calls, records an `applied` card, and Undo restores the captured `beforeSnapshot`. Both halves are
 * proved against the channel's real description, so a card that merely reads `Applied` proves
 * nothing.
 */
test('[REQ-ai-support-007.S1] [REQ-ai-support-007.S2] [REQ-ai-support-008.S2] YOLO executes the change immediately, records an applied card, and Undo restores the previous description', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Yolo Watch',
    description: 'Before YOLO',
  });
  const item = channelItem(channel);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Yolo Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  // ---- 1. Switch to YOLO and send. No approval step exists in this mode.
  await expect(proposeModeButton(page)).toHaveAttribute('aria-pressed', 'true');
  await yoloModeButton(page).click();
  await expect(yoloModeButton(page)).toHaveAttribute('aria-pressed', 'true');

  const yoloRequest = 'Change channel description to After YOLO';
  const sent = await sendFromPanel(page, yoloRequest);
  const settled = await awaitSettledTurnById(request, sent.turnId);
  expect(turnById(settled, sent.turnId)?.status).toBe('completed');

  // ---- 2. The change is already committed through the domain service, and the card says so.
  expect(await readDescription(request, item.id)).toBe('After YOLO');

  // A YOLO card is minted from the turn's first action, so it is read by this turn's id.
  const proposal = proposalOfTurn(await readProposals(request), sent.turnId);
  expect(proposal?.mode).toBe('yolo');
  expect(proposal?.status).toBe('applied');
  expect(proposal?.actions[0]?.status).toBe('applied');
  expect(proposal?.actions[0]?.beforeSnapshot).toEqual(
    expect.objectContaining({ description: 'Before YOLO' }),
  );
  expect(proposal?.actions[0]?.afterSnapshot).toEqual(
    expect.objectContaining({ description: 'After YOLO' }),
  );

  // This journey's own card: the panel renders the shared thread's earlier proposals too.
  const card = proposalCardFor(page, yoloRequest);
  await expect(card).toBeVisible();
  await expect(card.getByText('Applied', { exact: true })).toBeVisible();
  // Nothing is left to approve or discard, and the applied quick-write is the one undoable row.
  await expect(card.getByRole('button', { name: /^Apply \(/ })).toHaveCount(0);
  await expect(discardButton(card)).toHaveCount(0);
  await expect(undoButtons(card)).toHaveCount(1);

  // The page reflects the committed description without a manual reload of the form value.
  await expect(page.getByLabel(/Channel description/i)).toHaveValue('After YOLO');

  // ---- 3. Undo restores the captured snapshot and marks the row undone.
  await undoButtons(card).first().click();
  await expect(
    page.getByRole('status').getByText('Undo finished', { exact: true }),
  ).toBeVisible();

  await expect(card.getByText('Undone', { exact: true })).toBeVisible();
  await expect(undoButtons(card)).toHaveCount(0);
  expect(await readDescription(request, item.id)).toBe('Before YOLO');

  // The restored description survives a reload, so it is the server's state, not a cache.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Yolo Watch' })).toBeVisible();
  await expect(page.getByLabel(/Channel description/i)).toHaveValue('Before YOLO');
});

/**
 * REQ-ai-support-007.S1 proved from the server: a YOLO turn executes through the domain service
 * immediately, without a Panel click, and records an `applied` card with both snapshots.
 */
test('[REQ-ai-support-007.S1] a YOLO turn commits the description immediately and records an applied card', async ({
  request,
}) => {
  const channel = await createChannel(request, { name: 'Yolo Server', description: 'Before' });
  const item = channelItem(channel);

  const sent = await sendMessage(request, {
    message: 'Change channel description to After',
    mode: 'yolo',
    selection: item,
  });
  // A YOLO turn starts with no proposal (action-parity spec:44): its applied card is minted when
  // the worker records the first action, so the send can only answer `null`.
  expect(sent.proposalId).toBeNull();

  const settled = await awaitSettledTurnById(request, sent.turnId);
  expect(turnById(settled, sent.turnId)?.status).toBe('completed');
  expect(turnById(settled, sent.turnId)?.mode).toBe('yolo');

  // The change is committed through the domain service before any approval exists.
  expect(await readDescription(request, item.id)).toBe('After');

  // The card a client reads afterwards: the thread's own proposals, matched to this turn.
  const proposal = proposalOfTurn(await readProposals(request), sent.turnId);
  expect(proposal?.mode).toBe('yolo');
  expect(proposal?.status).toBe('applied');
  expect(proposal?.actions[0]?.status).toBe('applied');
  expect(proposal?.actions[0]?.beforeSnapshot).toEqual(
    expect.objectContaining({ description: 'Before' }),
  );
  expect(proposal?.actions[0]?.afterSnapshot).toEqual(
    expect.objectContaining({ description: 'After' }),
  );
});

/**
 * YOLO never needs an approval click, so a YOLO turn must never leave an `open` proposal behind:
 * the card is born applied, and the panel shows no primary Apply at any point.
 */
test('[REQ-ai-support-007.S1] [REQ-ai-support-008.S2] a YOLO turn shows an applied card with Undo and never an open proposal', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Yolo Card Watch',
    description: 'Straight through',
  });
  const item = channelItem(channel);

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Yolo Card Watch' })).toBeVisible();
  await openAssistantFromItem(page);

  await yoloModeButton(page).click();
  await expect(yoloModeButton(page)).toHaveAttribute('aria-pressed', 'true');
  const yoloRequest = 'Change channel description to Immediate value';
  const sent = await sendFromPanel(page, yoloRequest);
  const settled = await awaitSettledTurnById(request, sent.turnId);

  const card = proposalCardFor(page, yoloRequest);
  await expect(card).toBeVisible();
  await expect(applyButton(card)).toHaveCount(0);
  // No card in the whole panel offers Apply for this journey's YOLO proposal either.
  await expect(card.locator('.proposal-card__apply')).toHaveCount(0);
  await expect(undoButtons(card)).toHaveCount(1);

  // This journey's own turn left no open proposal behind (a YOLO card is born applied).
  const settledForTurn = await readProposals(request);
  const ownProposal = proposalOfTurn(settledForTurn, sent.turnId);
  expect(ownProposal?.status).not.toBe('open');
  expect(turnById(settled, sent.turnId)?.status).toBe('completed');
  expect(await readDescription(request, item.id)).toBe('Immediate value');
});
