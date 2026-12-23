import {
  ASSISTANT_MODE_STORAGE_KEY,
  askAssistantButton,
  assistantPanel,
  awaitSettledTurnById,
  channelItem,
  closeAssistantButton,
  composer,
  createChannel,
  openAssistantFromItem,
  openInAssistantFromBadge,
  proposalCardFor,
  proposeModeButton,
  proposedBadge,
  readOpenProposals,
  sendFromPanel,
  turnById,
  yoloModeButton,
} from './support/assistant.js';
import { expect, test } from './support/fixtures.js';
import { TID } from '../src/shared/ui/lib/test-ids.js';

/**
 * Journey 1 of the AI Support test plan (specs/changes/ai-support/test-plan.md §2): the owner opens
 * the one shared assistant panel from an item page, its mode survives a reload, and an open
 * proposal shows up on the item as a `Proposed change` badge that reopens the same panel.
 *
 * Every locator names what the owner sees, and the badge assertions read the server's open
 * proposals as well as the DOM, so a badge that is merely painted proves nothing.
 */
test('[REQ-ai-support-001.S1] [REQ-ai-support-001.S2] [REQ-ai-support-001.S3] the owner opens the single shared panel from a channel, its mode persists across a reload, and an open proposal shows a Proposed change badge', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Macro Watch',
    description: 'Central bank liquidity explainer',
  });
  const item = channelItem(channel);
  const prefill = 'Tighten the channel description';

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();

  // ---- 1. The item's Ask Assistant button opens the one shared panel with this item selected and
  // the request prefilled (M1). Exactly one panel is mounted, so no ad-hoc chat surface exists (N1).
  await openAssistantFromItem(page, prefill);
  await expect(assistantPanel(page)).toHaveCount(1);
  // The selection chip the panel renders for this item; the page's own channel name is not the
  // panel's, so the chip is read inside the panel and only its kind/title spans are matched.
  const selection = assistantPanel(page).getByTestId(TID.assistantSelection);
  await expect(selection.getByText('Channel', { exact: true })).toBeVisible();
  await expect(selection.getByText('Macro Watch', { exact: true })).toBeVisible();
  await expect(composer(page)).toHaveValue(prefill);

  // ---- 2. The mode defaults to Propose and is remembered per browser (M2).
  await expect(proposeModeButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(yoloModeButton(page)).toHaveAttribute('aria-pressed', 'false');

  // Toggle to YOLO, reload, reopen: the stored mode is what the fresh panel renders.
  await yoloModeButton(page).click();
  await expect(yoloModeButton(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate((key) => localStorage.getItem(key), ASSISTANT_MODE_STORAGE_KEY)).toBe(
    'yolo',
  );

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Macro Watch' })).toBeVisible();
  await askAssistantButton(page).click();
  await expect(assistantPanel(page)).toBeVisible();
  await expect(yoloModeButton(page)).toHaveAttribute('aria-pressed', 'true');

  // And it switches back cleanly, so the persistence is a preference, not a one-way latch.
  await proposeModeButton(page).click();
  await expect(proposeModeButton(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate((key) => localStorage.getItem(key), ASSISTANT_MODE_STORAGE_KEY)).toBe(
    'propose',
  );

  // ---- 3. A Propose-mode request leaves an open proposal, and the item page then shows the badge
  // for it while the channel itself is untouched (M3).
  const request3 = 'Update Macro Watch description to focus on central bank liquidity';
  const sent = await sendFromPanel(page, request3);
  const settled = await awaitSettledTurnById(request, sent.turnId);

  const openProposals = await readOpenProposals(request, item);
  expect(openProposals).toHaveLength(1);
  expect(openProposals[0]?.labels).toEqual(['Update channel']);

  // This journey's own card: the panel renders the shared thread's earlier proposals too.
  const card = proposalCardFor(page, request3);
  await expect(card).toBeVisible();
  expect(turnById(settled, sent.turnId)?.proposalId).toBe(openProposals[0]?.proposalId);
  await expect(card.getByRole('button', { name: 'Update channel' })).toBeVisible();

  await closeAssistantButton(page).click();
  await expect(assistantPanel(page)).toBeHidden();

  // The badge renders on the item the proposal targets, listing its pending action label.
  await page.reload();
  await expect(proposedBadge(page)).toBeVisible();
  await expect(proposedBadge(page).getByText('Proposed change', { exact: true })).toBeVisible();
  await expect(proposedBadge(page).getByText('Update channel', { exact: true })).toBeVisible();

  // Clicking Open in assistant reopens the one shared panel on that proposal's thread.
  await openInAssistantFromBadge(page);
  await expect(assistantPanel(page)).toHaveCount(1);
  await expect(proposalCardFor(page, request3)).toBeVisible();
});

/**
 * The second half of the same capability: one panel, never two. A second Ask Assistant click must
 * re-open the same shared panel instead of stacking another chat surface on the item page (N1).
 */
test('[REQ-ai-support-001.S1] an item page never mounts a second chat surface beside the one shared panel', async ({
  page,
  request,
}) => {
  const channel = await createChannel(request, {
    name: 'Second Surface',
    description: 'Only one assistant surface is allowed',
  });

  await page.goto(`/channels/${channel.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Second Surface' })).toBeVisible();

  // Before the panel is opened there is no chat surface at all on the item page.
  await expect(assistantPanel(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await openAssistantFromItem(page);

  // After it opens there is exactly one, and the page never grows a modal chat beside it.
  await expect(assistantPanel(page)).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A second ask-button click re-opens the same panel rather than stacking another one.
  await closeAssistantButton(page).click();
  await expect(assistantPanel(page)).toBeHidden();
  await askAssistantButton(page).click();
  await expect(assistantPanel(page)).toHaveCount(1);
});

/**
 * Owner review 2026-12-22 (`RULE-assistant-layer`): one header button on every page, and a layer
 * that never moves the page under it.
 */
test('[REQ-ai-support-001.S6] [UIC-C7] the assistant opens from the header on every page as a layer that leaves the page layout unchanged', async ({
  page,
  request,
}) => {
  // Five pages at three widths, each opened, measured and closed.
  test.setTimeout(120_000);
  const channel = await createChannel(request, {
    name: 'Layer Watch',
    description: 'The page must not move',
  });
  const paths = [
    '/channels',
    `/channels/${channel.id}`,
    `/channels/${channel.id}/series`,
    '/jobs',
    '/playbook',
  ];
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [320, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const path of paths) {
      const where = `${path} at ${width}px`;
      await page.goto(path);
      const header = page.getByRole('banner').filter({ has: askAssistantButton(page) });
      await expect(header.getByRole('button', { name: 'Toggle colour scheme' })).toBeVisible();
      const heading = page.getByRole('main').getByRole('heading', { level: 1 }).first();
      await expect(heading).toBeAttached();
      await page.waitForLoadState('networkidle');
      const main = page.getByRole('main');
      const boxes = (elements: Element[]) =>
        elements.map((el) => {
          const { x, y, width: w, height: h } = el.getBoundingClientRect();
          return [x, y + window.scrollY, w, h].map(Math.round);
        });
      const layout = async () => ({
        main: await main.evaluateAll(boxes),
        headings: await main.getByRole('heading').evaluateAll(boxes),
        buttons: await main.getByRole('button').evaluateAll(boxes),
      });
      const before = await layout();
      await askAssistantButton(page).click();
      await expect(assistantPanel(page), `${where}: the panel opens`).toBeVisible();
      expect(await layout(), `${where}: the page keeps its layout under the open panel`).toEqual(
        before,
      );
      await expect(composer(page)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(assistantPanel(page)).toBeHidden();
      await expect(askAssistantButton(page)).toBeFocused();
    }
  }
});
