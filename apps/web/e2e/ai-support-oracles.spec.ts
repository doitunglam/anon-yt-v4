import type { Page } from '@playwright/test';
import {
  applyButton,
  awaitSettledTurn,
  awaitSettledTurnById,
  channelItem,
  createChannel,
  holdAssistantQueue,
  openAssistantFromItem,
  proposalCardFor,
  proposeModeButton,
  proposedBadge,
  sendFromPanel,
  sendMessage,
  yoloModeButton,
} from './support/assistant.js';
import { expect, test } from './support/fixtures.js';
import {
  expectAlignment,
  expectAxeClean,
  expectMinFontSize,
  expectNoClippedText,
  expectReflow,
  expectToastsClearOfDialog,
  expectTokenForms,
  expectTouchTargets44,
  expectUniqueInteractiveNames,
} from './support/oracles.js';
import { expectNoTouchingRadii } from './support/oracles/radii.js';
import { createSeries } from './support/series.js';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';

/**
 * AI Support UI quality oracle suite (`REQ-ai-support-001`, `003`, `008`; `docs/ui-checklist.md`
 * `[UIC-B4]`, `[UIC-B7]`, `[UIC-C4]`, `[UIC-E3]`, `[UIC-F3]`, `[UIC-H2]`, `[UIC-H3]`, `[UIC-H8]`).
 *
 * Exercises `ProposedBadge` (multiple open proposals), `AssistantPanel` (transcript turns,
 * disabled mode indicator, `ToastSlot` error toast), and `ProposalCard` (open, applied+undo,
 * stale+refused) across `320×640`, `375×667`, `768×1024`, and `1440×900` in both `light` and
 * `dark` colour schemes.
 */

const ORACLE_CONTEXTS = [
  { width: 320, height: 640, scheme: 'light' as const },
  { width: 375, height: 667, scheme: 'dark' as const },
  { width: 768, height: 1024, scheme: 'light' as const },
  { width: 1440, height: 900, scheme: 'dark' as const },
] as const;

async function setViewportAndScheme(
  page: Page,
  ctx: { width: number; height: number; scheme: 'light' | 'dark' },
): Promise<void> {
  await page.setViewportSize({ width: ctx.width, height: ctx.height });
  await page.emulateMedia({ colorScheme: ctx.scheme });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme')),
    )
    .toBe(ctx.scheme);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test('[REQ-ai-support-001.S3] [UIC-E3] [UIC-B4] [UIC-B7] [UIC-F3] [UIC-H8] ProposedBadge with multiple open proposals uses a real list, distinct button names, and clean layout across viewports and schemes', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Badge Oracle Channel',
    description: 'Initial channel description',
  });
  const item = channelItem(channel);

  const first = await sendMessage(request, {
    threadId: 'assistant',
    message: 'Update Badge Oracle Channel description to draft one',
    mode: 'propose',
    selection: item,
  });
  await awaitSettledTurnById(request, first.turnId, 'assistant');

  const second = await sendMessage(request, {
    threadId: `assistant-oracle-${channel.id}`,
    message: 'Update Badge Oracle Channel description to draft two',
    mode: 'propose',
    selection: item,
  });
  await awaitSettledTurnById(request, second.turnId, `assistant-oracle-${channel.id}`);

  await page.goto(`/channels/${channel.id}`);
  await expect(proposedBadge(page)).toBeVisible();
  await expect(proposedBadge(page).getByRole('list').first()).toBeVisible();

  for (const ctx of ORACLE_CONTEXTS) {
    const label = `proposed-badge ${ctx.width}x${ctx.height} ${ctx.scheme}`;
    await setViewportAndScheme(page, ctx);
    await expectUniqueInteractiveNames(page, label);
    await expectNoTouchingRadii(page, label, { scope: proposedBadge(page) });
    await expectReflow(page, label);
    await expectNoClippedText(page, label);
    await expectTouchTargets44(page, label);
    await expectMinFontSize(page, label);
    await expectAxeClean(page, label);
  }
});

test('[REQ-ai-support-001.S4] [REQ-ai-support-008.S1] [REQ-ai-support-008.S2] [UIC-C4] [UIC-H2] [UIC-H3] [UIC-H8] AssistantPanel and ProposalCard satisfy token forms, alignment, radii, toast clearance, and mode visibility across viewports and schemes', async ({
  page,
  request,
  channelsApi,
}) => {
  const channel = await createChannel(request, {
    name: 'Panel Oracle Channel',
    description: 'Initial oracle description',
  });
  const item = channelItem(channel);

  const appliedRequest = 'Update Panel Oracle Channel description to applied value';
  const sentApplied = await sendMessage(request, {
    threadId: 'assistant',
    message: appliedRequest,
    mode: 'propose',
    selection: item,
  });
  await awaitSettledTurn(request, 'assistant');

  const staleRequest = 'Update Panel Oracle Channel description to stale value';
  const sentStale = await sendMessage(request, {
    threadId: 'assistant',
    message: staleRequest,
    mode: 'propose',
    selection: item,
  });
  await awaitSettledTurnById(request, sentStale.turnId, 'assistant');

  const series = await createSeries(request, channel.id, {
    title: 'Oracle Series',
    topic: 'Monetary policy',
  });
  const workflowRequest = 'Start plan for Oracle Series';
  const sentWorkflow = await sendMessage(request, {
    threadId: 'assistant',
    message: workflowRequest,
    mode: 'propose',
    selection: { kind: 'series', id: series.id, title: series.title },
  });
  await awaitSettledTurnById(request, sentWorkflow.turnId, 'assistant');

  await page.goto(`/channels/${channel.id}`);
  await openAssistantFromItem(page);

  const workflowCard = proposalCardFor(page, workflowRequest);
  await expect(workflowCard).toBeVisible();

  // Apply the first proposal so the card renders StatusPill ("Applied") + inline Undo.
  const appliedCard = proposalCardFor(page, appliedRequest);
  await expect(appliedCard).toBeVisible();
  await applyButton(appliedCard).click();
  await expect(page.getByRole('status').getByText('Apply finished', { exact: true })).toBeVisible();
  await expect(appliedCard.getByTestId(TID.proposalActionStatus)).toHaveText('Applied');
  await appliedCard.getByRole('button', { name: 'Update channel' }).click();
  await expect(appliedCard.getByTestId(TID.proposalDiffRow)).toBeVisible();

  // Make the second proposal stale via an external channel edit, then apply it on a phone
  // viewport to raise the stale Apply error toast in the panel's reserved ToastSlot (must never
  // overlap ProposalCard or controls on phone).
  await setViewportAndScheme(page, { width: 375, height: 667, scheme: 'light' });
  await channelsApi.update(channel.id, { description: 'Owner concurrent edit' });
  const staleCard = proposalCardFor(page, staleRequest);
  await expect(staleCard).toBeVisible();
  await applyButton(staleCard).click();
  const staleToast = page.getByTestId(TID.toastItem).last();
  await expect(staleToast).toHaveAttribute('data-status', 'error');
  await expect(staleToast).toContainText('Could not apply proposal: Changed since proposed');
  await expect(staleCard.getByText('Stale', { exact: true })).toBeVisible();
  await expect(staleCard.getByText('Changed since proposed', { exact: true })).toBeVisible();
  await expectToastsClearOfDialog(page, 'assistant-panel-apply-failed 375x667 light');

  // Keep the first proposal in view too so both applied+undo and stale cards are verified.
  expect(sentApplied.turnId).toBeTruthy();

  for (const ctx of ORACLE_CONTEXTS) {
    const label = `assistant-panel-cards ${ctx.width}x${ctx.height} ${ctx.scheme}`;
    await setViewportAndScheme(page, ctx);
    await expectTokenForms(page, label);
    await expectNoTouchingRadii(page, label);
    await expectAlignment(page, label);
    await expectToastsClearOfDialog(page, label);
    await expectReflow(page, label);
    await expectNoClippedText(page, label);
    await expectTouchTargets44(page, label);
    await expectMinFontSize(page, label);
    await expectAxeClean(page, label);
  }

  // Verify Propose/YOLO selected state remains visually distinct while disabled during a running turn.
  const hold = await holdAssistantQueue();
  try {
    await sendFromPanel(page, 'Hold this turn to inspect disabled mode toggle');
    await expect(proposeModeButton(page)).toBeDisabled();
    await expect(yoloModeButton(page)).toBeDisabled();
    await expect(proposeModeButton(page)).toHaveAttribute('aria-pressed', 'true');
    const [proposeBg, yoloBg] = await Promise.all([
      proposeModeButton(page).evaluate((el) => window.getComputedStyle(el).backgroundColor),
      yoloModeButton(page).evaluate((el) => window.getComputedStyle(el).backgroundColor),
    ]);
    expect(proposeBg).not.toBe(yoloBg);
    await expectTokenForms(page, 'assistant-panel-streaming');
  } finally {
    const cancelBtn = page.getByRole(UI.assistantCancelButton.role, {
      name: UI.assistantCancelButton.name,
    });
    if ((await cancelBtn.count()) > 0) {
      await cancelBtn.click();
    }
    await hold.release();
  }
});
