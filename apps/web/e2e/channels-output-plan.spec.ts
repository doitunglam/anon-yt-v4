import type { Locator, Page } from '@playwright/test';
import type { ChannelDetail } from '@aio/contract';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  card,
  expandStep,
  openChannelDetail,
  outputItem,
  refetchOnReconnect,
  stepRow,
} from './support/app.js';
import type { ContextSpec } from './support/contexts.js';
import { PAIRWISE_CONTEXTS, formatContext, openContextPage } from './support/contexts.js';
import {
  expectCardsFitViewport,
  expectStepFoldAboveGateBand,
  expectTouchTargets44,
} from './support/oracles.js';
import { seedNominalProfile } from './support/profiles.js';

/**
 * Journey 2 of the Channel test plan (specs/changes/channel/test-plan.md §2): the owner shapes the
 * production plan (a custom document output, an approver change, the salvage sentence control) and
 * walks every step from `Pause for me` to `Keep going` until no review pauses remain. Every write
 * goes through the real API into Postgres, so the assertions read the server back as well as the page.
 *
 * The Timeline, drag-reorder, popover/tooltip layering, and per-step collapse checks this journey
 * reaches are proved here rather than in the cross-cutting quality suite.
 */

/** Newest toast matching `text` (supports title + optional consequence subtitle inside `TID.toastItem`). */
function newestToastContaining(page: Page, text: string | RegExp): Locator {
  return page.getByTestId(TID.toastItem).filter({ hasText: text }).last();
}

/** Locates a `SegmentedControl` radio option by registry role+name and selects it via its visible label. */
async function selectSegmentedOption(
  scope: Page | Locator,
  option: { role: 'radio'; name: string },
): Promise<void> {
  const radio = scope.getByRole(option.role, { name: option.name });
  await expect(radio).toBeAttached();
  await scope.getByText(option.name, { exact: true }).click();
}

/** The approver of every output in one step, as `channels.get` reports it. */
function approversOf(channel: ChannelDetail, step: string): string[] {
  return channel.outputPlan.types.filter((type) => type.step === step).map((type) => type.approver);
}

const STEPS = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;

/** Output names the owner can see in one step (rows hidden by the step collapse excluded). */
async function shownStepNames(page: Page, step: string): Promise<string[]> {
  return stepRow(page, step)
    .getByTestId(TID.outputItemName)
    .filter({ visible: true })
    .allTextContents();
}

function toastContaining(page: Page, text: string): Locator {
  return page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem).filter({ hasText: text });
}

function findContext(id: string): ContextSpec {
  const found = PAIRWISE_CONTEXTS.find((ctx) => ctx.id === id);
  if (!found) throw new Error(`Unknown context id: ${id}`);
  return found;
}

test('[REQ-channel-006.S1] [REQ-channel-014.S2] owner adds an output, changes approvers and salvage, then goes full vibe', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  await page.goto(`/channels/${channel.id}`);
  const detailHeading = UI.channelDetailHeading('Anon Analyst');
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();
  await expect(
    page.getByRole(UI.salvageOptionRadio('AI repairs it').role, {
      name: UI.salvageOptionRadio('AI repairs it').name,
    }),
  ).toBeChecked();
  await expect(
    stepRow(page, 'script').getByRole(UI.stepGateRadio('Pause for me').role, {
      name: UI.stepGateRadio('Pause for me').name,
    }),
  ).toBeChecked();

  // 1. Add a `document` output called `Sponsor Read` to the script step, approved by the owner.
  await page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }).click();
  const addOutputModal = page.getByRole(UI.addOutputModal.role, { name: UI.addOutputModal.name });
  await expect(addOutputModal).toBeVisible();
  await addOutputModal
    .getByRole(UI.outputNameInput.role, { name: UI.outputNameInput.name })
    .fill('Sponsor Read');
  await addOutputModal
    .getByRole(UI.outputKindSelect.role, { name: UI.outputKindSelect.name, exact: true })
    .selectOption('document');
  // A `document` kind belongs to no fixed step, so the step stays the owner's to choose.
  await expect(
    addOutputModal.getByRole(UI.outputStepSelect.role, { name: UI.outputStepSelect.name }),
  ).toBeEnabled();
  await addOutputModal
    .getByRole(UI.outputStepSelect.role, { name: UI.outputStepSelect.name })
    .selectOption('script');
  await addOutputModal
    .getByRole(UI.outputApproverSelect.role, { name: UI.outputApproverSelect.name })
    .selectOption('owner');
  await addOutputModal
    .getByRole(UI.outputBriefInput.role, { name: UI.outputBriefInput.name })
    .fill('A sponsor-facing summary of the episode.');
  await addOutputModal
    .getByRole(UI.saveNewOutputButton.role, { name: UI.saveNewOutputButton.name })
    .click();
  await expect(newestToastContaining(page, 'Added Sponsor Read to Script')).toBeVisible();

  const scriptStep = stepRow(page, 'script');
  await expect(scriptStep.getByText('5 outputs')).toBeVisible();
  const sponsor = outputItem(page, 'Sponsor Read');
  await expect(sponsor).toBeVisible();
  await expect(sponsor.getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'you');
  await expect(sponsor.getByTestId(TID.actorChip)).toHaveText('You');

  // 2. The Script output itself changes to an agent approver ...
  const scriptOutput = outputItem(page, 'Script');
  await scriptOutput.getByTestId(TID.actorChip).click();
  await expect(newestToastContaining(page, 'An agent now signs off on Script')).toBeVisible();
  await expect(scriptOutput.getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'agent');
  await expect(scriptOutput.getByTestId(TID.actorChip)).toHaveText('Agent');

  // ... and the channel switches to manual salvage ("I fix it").
  await selectSegmentedOption(page, UI.salvageOptionRadio('I fix it'));
  await expect(newestToastContaining(page, 'Failed outputs now wait for you')).toBeVisible();
  await expect(
    page.getByRole(UI.salvageOptionRadio('I fix it').role, {
      name: UI.salvageOptionRadio('I fix it').name,
    }),
  ).toBeChecked();

  const afterPlan = await channelsApi.get(channel.id);
  const sponsorType = afterPlan.outputPlan.types.find((type) => type.name === 'Sponsor Read');
  const scriptType = afterPlan.outputPlan.types.find((type) => type.name === 'Script');
  expect(sponsorType).toMatchObject({
    kind: 'document',
    step: 'script',
    approver: 'owner',
    brief: 'A sponsor-facing summary of the episode.',
  });
  expect(sponsorType?.id).not.toBe('');
  // The preset's own Script keeps its id and only its approver changed.
  expect(scriptType?.id).toBe(channel.outputPlan.types.find((type) => type.name === 'Script')?.id);
  expect(scriptType?.approver).toBe('agent');
  expect(afterPlan.outputPlan.salvage).toBe('manual');

  // 3. Switching the `script` step to Keep going approves every output in that step by the agent.
  await selectSegmentedOption(stepRow(page, 'script'), UI.stepGateRadio('Keep going'));
  await expect(newestToastContaining(page, 'Episodes no longer wait after Script')).toBeVisible();
  await expect(
    stepRow(page, 'script').getByRole(UI.stepGateRadio('Keep going').role, {
      name: UI.stepGateRadio('Keep going').name,
    }),
  ).toBeChecked();
  await expect(stepRow(page, 'script').getByTestId(TID.gateBand)).toHaveAttribute(
    'data-gate',
    'flow',
  );
  await expect(stepRow(page, 'script').getByTestId(TID.gateBand)).toContainText(
    'Continues to Material automatically',
  );
  await expect(stepRow(page, 'script').getByTestId(TID.actorChip)).toHaveText([
    'Agent',
    'Agent',
    'Agent',
    'Agent',
    'Agent',
  ]);
  expect(approversOf(await channelsApi.get(channel.id), 'script')).toEqual([
    'agent',
    'agent',
    'agent',
    'agent',
    'agent',
  ]);

  // 4. Switching the remaining four steps leaves every gate open: No review pauses.
  for (const step of STEPS.filter((id) => id !== 'script')) {
    const row = stepRow(page, step);
    await expect(
      row.getByRole(UI.stepGateRadio('Pause for me').role, {
        name: UI.stepGateRadio('Pause for me').name,
      }),
    ).toBeChecked();
    await selectSegmentedOption(row, UI.stepGateRadio('Keep going'));
    await expect(newestToastContaining(page, /Episodes no longer wait after /)).toBeVisible();
    await expect(
      row.getByRole(UI.stepGateRadio('Keep going').role, {
        name: UI.stepGateRadio('Keep going').name,
      }),
    ).toBeChecked();
  }
  const planCard = card(page, UI.outputPlanSectionHeading.name);
  await expect(planCard.getByText('15 outputs · No review pauses')).toBeVisible();
  await expect(planCard.getByText('Full vibe')).toHaveCount(0);
  await expect(stepRow(page, 'assembly').getByTestId(TID.gateBand)).toContainText(
    'Episode is published without a final review',
  );

  const fullVibe = await channelsApi.get(channel.id);
  expect(fullVibe.reviewMap.fullVibe).toBe(true);
  expect(fullVibe.reviewMap.steps.map((step) => step.mode)).toEqual([
    'auto',
    'auto',
    'auto',
    'auto',
    'auto',
  ]);

  // The state is the server's answer, not page-only: a reload shows it again.
  await page.reload();
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();
  await expect(planCard.getByText('15 outputs · No review pauses')).toBeVisible();
  await expect(
    page.getByRole(UI.salvageOptionRadio('I fix it').role, {
      name: UI.salvageOptionRadio('I fix it').name,
    }),
  ).toBeChecked();
  for (const step of STEPS) {
    await expect(
      stepRow(page, step).getByRole(UI.stepGateRadio('Keep going').role, {
        name: UI.stepGateRadio('Keep going').name,
      }),
    ).toBeChecked();
  }
  await expect(stepRow(page, 'script').getByText('5 outputs')).toBeVisible();
});

test('[REQ-channel-030.S1] [REQ-channel-036.S1] [REQ-channel-036.S2] [UIC-H2] [UIC-H3] Production plan renders aligned Timeline, gate bands, shared-grid rows, token forms, legend, and #production-plan anchor', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Studio Desk Plan',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(`/channels/${channel.id}`);
    const detailHeading = UI.channelDetailHeading('Studio Desk Plan');
    await expect(
      page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
    ).toBeVisible();

    const planCard = card(page, UI.outputPlanSectionHeading.name);
    await expect(planCard).toBeVisible();
    await expect(planCard).toHaveAttribute('id', 'production-plan');
    await expect(planCard.getByText('14 outputs · 5 review pauses')).toBeVisible();
    await expect(planCard.getByText(/If an output fails its checks/)).toBeVisible();
    await expect(planCard.getByText(/who signs off on the output/i)).toBeVisible();
    await expect(planCard.getByText(/pipeline waits for your review/i)).toBeVisible();
    await expect(planCard.getByText(/^\s*1\.\s+Topic/)).toHaveCount(0);

    // No card drop shadow at rest (REQ-channel-036 N3)
    const cardShadow = await planCard.evaluate((el) => window.getComputedStyle(el).boxShadow);
    expect(cardShadow).toBe('none');

    // Timeline 32px bullet centres vertically on step title line box (±1px)
    for (const step of STEPS) {
      const stepEl = stepRow(page, step);
      await expect(stepEl.getByTestId(TID.gateBand)).toBeVisible();
      const titleBox = await stepEl.getByRole('heading', { level: 3 }).boundingBox();
      expect(titleBox, `step ${step} must render an h3 title`).not.toBeNull();

      const bulletRect = await stepEl.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const elem = node as HTMLElement;
          const rect = elem.getBoundingClientRect();
          if (rect.width >= 28 && rect.width <= 36 && rect.height >= 28 && rect.height <= 36) {
            // Confirm it holds an icon SVG (the step bullet) and not a button
            if (elem.tagName !== 'BUTTON' && elem.getElementsByTagName('svg').length > 0) {
              return { top: rect.top, height: rect.height, width: rect.width };
            }
          }
          node = walker.nextNode();
        }
        return null;
      });
      expect(
        bulletRect,
        `step ${step} (${viewport.width}px) must render a 32px Tabler bullet`,
      ).not.toBeNull();
      const bulletCenterY = bulletRect!.top + bulletRect!.height / 2;
      const titleCenterY = titleBox!.y + titleBox!.height / 2;
      expect(
        Math.abs(bulletCenterY - titleCenterY),
        `step ${step} (${viewport.width}px) bullet center (${bulletCenterY}) vs title center (${titleCenterY})`,
      ).toBeLessThanOrEqual(1.5);
    }

    // Shared output row column grid alignment (±1px) across mixed kind==name (`Script`, `Video`) and distinct (`Research` / `Fact sheet`) rows
    // Script (4) and Assembly (5) start collapsed to 3 rows (REQ-channel-030 M7): expand both
    await expandStep(page, 'Script', 1);
    await expandStep(page, 'Assembly', 2);
    const rows = planCard.getByTestId(TID.outputItem);
    await expect(rows).toHaveCount(14);
    const firstRow = rows.first();
    const expectedGripX = (await firstRow.getByRole('button', { name: /^Reorder / }).boundingBox())!
      .x;
    const expectedNameX = (await firstRow.getByTestId(TID.outputItemName).boundingBox())!.x;
    const expectedActorX = (await firstRow.getByTestId(TID.actorChip).boundingBox())!.x;
    const expectedMenuX = (await firstRow
      .getByRole('button', { name: /^Actions for / })
      .boundingBox())!.x;

    for (let i = 0; i < 14; i += 1) {
      const row = rows.nth(i);
      const gripX = (await row.getByRole('button', { name: /^Reorder / }).boundingBox())!.x;
      const nameX = (await row.getByTestId(TID.outputItemName).boundingBox())!.x;
      const actorX = (await row.getByTestId(TID.actorChip).boundingBox())!.x;
      const menuX = (await row.getByRole('button', { name: /^Actions for / }).boundingBox())!.x;

      expect(Math.abs(gripX - expectedGripX)).toBeLessThanOrEqual(1);
      expect(Math.abs(nameX - expectedNameX)).toBeLessThanOrEqual(1);
      expect(Math.abs(actorX - expectedActorX)).toBeLessThanOrEqual(1);
      expect(Math.abs(menuX - expectedMenuX)).toBeLessThanOrEqual(1);

      // Never >= 3 icon-only buttons in a row (REQ-channel-036 N3)
      const iconButtonCount = await row.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
        let count = 0;
        let node = walker.nextNode();
        while (node) {
          const elem = node as HTMLElement;
          if (elem.tagName === 'BUTTON' && (elem.textContent ?? '').trim() === '') {
            count += 1;
          }
          node = walker.nextNode();
        }
        return count;
      });
      expect(iconButtonCount).toBeLessThan(3);
    }

    // Distinct token forms: CategoryText has no fill/border; You vs Agent ActorChips have distinct styling
    const researchCategory = outputItem(page, 'Research').getByTestId(TID.categoryText);
    await expect(researchCategory).toHaveText('Fact sheet');
    const catStyle = await researchCategory.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { bg: cs.backgroundColor, borderWidth: cs.borderTopWidth };
    });
    expect(catStyle.bg).toBe('rgba(0, 0, 0, 0)');
    expect(catStyle.borderWidth).toBe('0px');
    await expect(outputItem(page, 'Script').getByTestId(TID.categoryText)).toHaveCount(0);

    // In both light and dark schemes, You avatar is filled ink (non-transparent) and distinct from Agent (outlined)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme')),
        )
        .toBe(scheme);
      const readAvatarFill = (el: Element): string => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
        let node = walker.nextNode();
        while (node) {
          const elem = node as HTMLElement;
          const r = elem.getBoundingClientRect();
          const cs = window.getComputedStyle(elem);
          if (r.width >= 14 && r.width <= 26 && Math.abs(r.width - r.height) <= 2) {
            const bg = cs.backgroundColor;
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
          }
          node = walker.nextNode();
        }
        return 'transparent';
      };
      const youFill = await outputItem(page, 'Script')
        .getByTestId(TID.actorChip)
        .evaluate(readAvatarFill);
      const agentFill = await outputItem(page, 'Clippings')
        .getByTestId(TID.actorChip)
        .evaluate(readAvatarFill);
      expect(youFill, `You avatar must have a non-transparent fill in ${scheme}`).not.toBe(
        'transparent',
      );
      expect(youFill, `You and Agent avatars must have distinct fills in ${scheme}`).not.toBe(
        agentFill,
      );
    }
    await page.emulateMedia({ colorScheme: 'light' });
  }
});

test('[REQ-channel-030.S2] [REQ-channel-035.S2] [UIC-H4] Production plan mutations settle to consequence toasts and Remove from plan supports Undo', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Consequence Toasts',
    niche: 'finance',
    description: 'Plain-English breakdowns.',
  });

  await page.goto(`/channels/${channel.id}`);
  const detailHeading = UI.channelDetailHeading('Consequence Toasts');
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  // 1. Reorder Thumbnail B before Thumbnail A via row ⋯ menu (4th Assembly row: expand first)
  await expandStep(page, 'Assembly', 2);
  const thumbBMenu = UI.outputActionsMenu('Thumbnail B');
  await page.getByRole(thumbBMenu.role, { name: thumbBMenu.name }).click();
  await expect(
    page.getByRole(UI.editOutputBriefMenuItem.role, { name: UI.editOutputBriefMenuItem.name }),
  ).toBeVisible();
  await page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }).click();
  await expect(
    newestToastContaining(page, 'Thumbnail B is now made third in Assembly'),
  ).toBeVisible();

  const afterReorder = await channelsApi.get(channel.id);
  const assemblyNames = afterReorder.outputPlan.types
    .filter((t) => t.step === 'assembly')
    .map((t) => t.name);
  expect(assemblyNames).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

  // 2. Remove Shorts via row ⋯ menu -> consequence toast + Undo restoring Shorts via CAS
  const shortsMenu = UI.outputActionsMenu('Shorts');
  await page.getByRole(shortsMenu.role, { name: shortsMenu.name }).click();
  await page
    .getByRole(UI.removeOutputMenuItem.role, { name: UI.removeOutputMenuItem.name })
    .click();

  const removedToast = newestToastContaining(page, 'Removed Shorts');
  await expect(removedToast).toBeVisible();
  await expect(outputItem(page, 'Shorts')).toHaveCount(0);
  expect(
    (await channelsApi.get(channel.id)).outputPlan.types.some((t) => t.name === 'Shorts'),
  ).toBe(false);

  await removedToast.getByRole(UI.toastUndoButton.role, { name: UI.toastUndoButton.name }).click();
  await expect(outputItem(page, 'Shorts')).toBeVisible();
  await expect(newestToastContaining(page, 'Shorts is back in Assembly.')).toBeVisible();
  await expect(newestToastContaining(page, 'Added Shorts to Assembly')).toHaveCount(0);
  expect(
    (await channelsApi.get(channel.id)).outputPlan.types.some((t) => t.name === 'Shorts'),
  ).toBe(true);

  // 3. Salvage back and forth settles to exact consequence toasts (never bare "Saved")
  await selectSegmentedOption(page, UI.salvageOptionRadio('I fix it'));
  await expect(newestToastContaining(page, 'Failed outputs now wait for you')).toBeVisible();
  await selectSegmentedOption(page, UI.salvageOptionRadio('AI repairs it'));
  await expect(
    newestToastContaining(page, 'Failed outputs are repaired by an agent'),
  ).toBeVisible();

  // 4. Step gate back and forth
  await selectSegmentedOption(stepRow(page, 'script'), UI.stepGateRadio('Keep going'));
  await expect(newestToastContaining(page, 'Episodes no longer wait after Script')).toBeVisible();
  await selectSegmentedOption(stepRow(page, 'script'), UI.stepGateRadio('Pause for me'));
  await expect(newestToastContaining(page, 'Episodes now wait for you after Script')).toBeVisible();

  // 5. Actor toggle back and forth
  await outputItem(page, 'Script').getByTestId(TID.actorChip).click();
  await expect(newestToastContaining(page, 'An agent now signs off on Script')).toBeVisible();
  await outputItem(page, 'Script').getByTestId(TID.actorChip).click();
  await expect(newestToastContaining(page, 'You now sign off on Script')).toBeVisible();
});

test('[REQ-channel-030.S5] owner edits output brief and checks via row menu modal with dirty-close confirm and CAS persistence', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Brief Editor Channel',
    niche: 'finance',
    description: 'Plain-English breakdowns.',
  });

  await page.goto(`/channels/${channel.id}`);
  const detailHeading = UI.channelDetailHeading('Brief Editor Channel');
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  const scriptMenu = UI.outputActionsMenu('Script');
  await page.getByRole(scriptMenu.role, { name: scriptMenu.name }).click();
  await page
    .getByRole(UI.editOutputBriefMenuItem.role, { name: UI.editOutputBriefMenuItem.name })
    .click();

  const dialogId = UI.editOutputModal('Script');
  const modal = page.getByRole(dialogId.role, { name: dialogId.name });
  await expect(modal).toBeVisible();
  await expect(modal.getByText('No changes')).toBeVisible();

  const briefInput = modal.getByRole(UI.outputBriefInput.role, {
    name: UI.outputBriefInput.name,
    exact: true,
  });
  const checksInput = modal.getByRole(UI.outputChecksInput.role, {
    name: UI.outputChecksInput.name,
    exact: true,
  });
  const saveBtn = modal.getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });
  await expect(saveBtn).toBeDisabled();

  // Edit Brief and Checks -> Escape prompts in place; Keep editing preserves draft
  await briefInput.fill('Tight 10-minute plain-English script.');
  await checksInput.fill('Cite primary filing\n\nNo jargon without definition');
  await expect(modal.getByText('Unsaved changes')).toBeVisible();
  await expect(saveBtn).toBeEnabled();

  await page.keyboard.press('Escape');
  await expect(
    modal.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
  ).toBeVisible();
  await modal.getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }).click();
  await expect(briefInput).toHaveValue('Tight 10-minute plain-English script.');

  // Save persists via CAS and settles consequence toast while keeping modal open clean
  await saveBtn.click();
  await expect(
    newestToastContaining(
      page,
      'Script brief saved. Applies to episodes that have not reached Script yet.',
    ),
  ).toBeVisible();
  await expect(modal.getByText('No changes')).toBeVisible();
  await expect(saveBtn).toBeDisabled();

  const savedScript = (await channelsApi.get(channel.id)).outputPlan.types.find(
    (type) => type.name === 'Script',
  );
  expect(savedScript?.brief).toBe('Tight 10-minute plain-English script.');
  expect(savedScript?.checklist).toEqual(['Cite primary filing', 'No jargon without definition']);

  // Dirty close with Discard changes closes without persisting the unsaved edit
  await briefInput.fill('Discarded draft.');
  await modal.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }).click();
  await modal
    .getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name })
    .click();
  await expect(modal).toHaveCount(0);

  const afterDiscard = (await channelsApi.get(channel.id)).outputPlan.types.find(
    (type) => type.name === 'Script',
  );
  expect(afterDiscard?.brief).toBe('Tight 10-minute plain-English script.');

  // Reopening shows the server-saved brief and checks
  await page.getByRole(scriptMenu.role, { name: scriptMenu.name }).click();
  await page
    .getByRole(UI.editOutputBriefMenuItem.role, { name: UI.editOutputBriefMenuItem.name })
    .click();
  await expect(modal).toBeVisible();
  await expect(briefInput).toHaveValue('Tight 10-minute plain-English script.');
  await expect(checksInput).toHaveValue('Cite primary filing\nNo jargon without definition');
});

/**
 * REQ-channel-030.S6 (ui-guide §1.4: the Production plan primary workspace card stays <= 1.2 viewports
 * at 1440x900): a step with more than
 * 3 outputs shows 3 rows + `Show N more in <Step>`; the expanded state is per step and survives a
 * refetch; moving into a hidden index or adding to a collapsed step expands it.
 */
test('[REQ-channel-030.S6] steps with more than 3 outputs collapse to 3 rows; expand, refetch, move and add keep the affected rows visible', async ({
  page,
  channelsApi,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const channel = await channelsApi.create({
    name: 'Collapsed Plan',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  await page.goto(`/channels/${channel.id}`);
  const detailHeading = UI.channelDetailHeading('Collapsed Plan');
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  const moreAssembly = UI.showMoreStepOutputsButton('Assembly', 2);
  const lessAssembly = UI.showLessStepOutputsButton('Assembly');
  const moreScript = UI.showMoreStepOutputsButton('Script', 1);
  const lessScript = UI.showLessStepOutputsButton('Script');

  // At rest: 5 outputs -> 3 rows + "Show 2 more in Assembly"; 4 -> 3 rows + "Show 1 more in Script"
  await expect(page.getByRole(moreAssembly.role, { name: moreAssembly.name })).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toEqual(['Video', 'Package', 'Thumbnail A']);
  await expect(stepRow(page, 'assembly').getByText('5 outputs')).toBeVisible();
  await expect(page.getByRole(moreScript.role, { name: moreScript.name })).toBeVisible();
  expect(await shownStepNames(page, 'script')).toEqual(['Script', 'Disclaimer', 'Voice-over']);
  // 1-2 outputs: every row shows and no toggle
  for (const step of ['topic', 'investigation', 'material']) {
    await expect(
      stepRow(page, step).getByRole('button', { name: /^Show (\d+ more|less) in / }),
    ).toHaveCount(0);
  }
  await expect(page.getByRole(lessAssembly.role, { name: lessAssembly.name })).toHaveCount(0);

  // Expand Assembly only: all five rows, Script keeps its own collapsed state
  await page.getByRole(moreAssembly.role, { name: moreAssembly.name }).click();
  await expect(page.getByRole(lessAssembly.role, { name: lessAssembly.name })).toBeVisible();
  await expect(page.getByRole(moreAssembly.role, { name: moreAssembly.name })).toHaveCount(0);
  expect(await shownStepNames(page, 'assembly')).toEqual([
    'Video',
    'Package',
    'Thumbnail A',
    'Thumbnail B',
    'Shorts',
  ]);
  expect(await shownStepNames(page, 'script')).toEqual(['Script', 'Disclaimer', 'Voice-over']);

  // A live refetch keeps the owner's expanded step expanded (N5)
  await refetchOnReconnect(page, channel.id);
  await expect(page.getByRole(lessAssembly.role, { name: lessAssembly.name })).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toHaveLength(5);

  // "Show less in Assembly" collapses back to 3 rows
  await page.getByRole(lessAssembly.role, { name: lessAssembly.name }).click();
  await expect(page.getByRole(moreAssembly.role, { name: moreAssembly.name })).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toEqual(['Video', 'Package', 'Thumbnail A']);

  // Move Thumbnail A down into the hidden 4th index: Assembly expands and Thumbnail A stays visible
  const thumbAMenu = UI.outputActionsMenu('Thumbnail A');
  await page.getByRole(thumbAMenu.role, { name: thumbAMenu.name }).click();
  await page.getByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }).click();
  await expect(
    newestToastContaining(page, 'Thumbnail A is now made fourth in Assembly'),
  ).toBeVisible();
  await expect(page.getByRole(lessAssembly.role, { name: lessAssembly.name })).toBeVisible();
  await expect(outputItem(page, 'Thumbnail A')).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toEqual([
    'Video',
    'Package',
    'Thumbnail B',
    'Thumbnail A',
    'Shorts',
  ]);

  // Add an output to the collapsed Script step: Script expands and the new row is visible
  await page.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }).click();
  const addOutputModal = page.getByRole(UI.addOutputModal.role, { name: UI.addOutputModal.name });
  await expect(addOutputModal).toBeVisible();
  await addOutputModal
    .getByRole(UI.outputNameInput.role, { name: UI.outputNameInput.name })
    .fill('Sponsor Read');
  await addOutputModal
    .getByRole(UI.outputKindSelect.role, { name: UI.outputKindSelect.name, exact: true })
    .selectOption('document');
  await addOutputModal
    .getByRole(UI.outputStepSelect.role, { name: UI.outputStepSelect.name })
    .selectOption('script');
  await addOutputModal
    .getByRole(UI.outputBriefInput.role, { name: UI.outputBriefInput.name })
    .fill('A sponsor-facing summary of the episode.');
  await addOutputModal
    .getByRole(UI.saveNewOutputButton.role, { name: UI.saveNewOutputButton.name })
    .click();
  await expect(newestToastContaining(page, 'Added Sponsor Read to Script')).toBeVisible();
  await expect(page.getByRole(lessScript.role, { name: lessScript.name })).toBeVisible();
  await expect(outputItem(page, 'Sponsor Read')).toBeVisible();
  expect(await shownStepNames(page, 'script')).toContain('Sponsor Read');

  // Collapsed again, the Production plan card stays within 1.2 viewports at 1440x900 (ui-guide §1.4)
  await page.getByRole(lessScript.role, { name: lessScript.name }).click();
  await page.getByRole(lessAssembly.role, { name: lessAssembly.name }).click();
  await expect(
    page.getByRole(UI.showMoreStepOutputsButton('Script', 2).role, {
      name: UI.showMoreStepOutputsButton('Script', 2).name,
    }),
  ).toBeVisible();
  await expect(page.getByRole(moreAssembly.role, { name: moreAssembly.name })).toBeVisible();
  await expectCardsFitViewport(page, '1440x900 Production plan collapsed');
});

test('[REQ-channel-030.S7] the step fold toggle sits above a full-width gate band across viewports', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Fold Above Gate',
    niche: 'finance',
    description: 'Verifies fold toggle sits above full-width gate band.',
  });

  const viewports = [
    { width: 375, height: 667, maxBandLines: 2 },
    { width: 768, height: 1024, maxBandLines: undefined },
    { width: 1440, height: 900, maxBandLines: undefined },
  ] as const;

  const moreScript = UI.showMoreStepOutputsButton('Script', 1);
  const moreAssembly = UI.showMoreStepOutputsButton('Assembly', 2);
  const lessAssembly = UI.showLessStepOutputsButton('Assembly');

  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(`/channels/${channel.id}`);
    const detailHeading = UI.channelDetailHeading('Fold Above Gate');
    await expect(
      page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
    ).toBeVisible();

    const labelBase = `${vp.width}x${vp.height}`;

    // Collapsed state: both Script and Assembly fold toggles sit above full-width gate bands
    await expectStepFoldAboveGateBand(page, `${labelBase} :: script collapsed`, {
      step: 'script',
      toggle: page.getByRole(moreScript.role, { name: moreScript.name }),
      maxBandLines: vp.maxBandLines,
    });
    await expectStepFoldAboveGateBand(page, `${labelBase} :: assembly collapsed`, {
      step: 'assembly',
      toggle: page.getByRole(moreAssembly.role, { name: moreAssembly.name }),
      maxBandLines: vp.maxBandLines,
    });

    // Expanded Assembly: Show less in Assembly still sits above full-width gate band
    await page.getByRole(moreAssembly.role, { name: moreAssembly.name }).click();
    await expectStepFoldAboveGateBand(page, `${labelBase} :: assembly expanded`, {
      step: 'assembly',
      toggle: page.getByRole(lessAssembly.role, { name: lessAssembly.name }),
      maxBandLines: vp.maxBandLines,
    });
  }
});

test('[REQ-channel-029.S1] [REQ-channel-030.S1] idle channel omits activity zone and renders five steps as a Timeline without numbering', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Timeline Finance',
    niche: 'finance',
    description: 'Five steps.',
  });

  await openChannelDetail(page, channel.id, 'Timeline Finance');

  await expect(page.getByTestId(TID.activityZone)).toHaveCount(0);
  await expect(page.getByText('Nothing in production')).toHaveCount(0);

  for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
    await expect(page.getByTestId(TID.stepTimelineItem(step))).toBeVisible();
  }
  await expect(page.getByText(/^\s*1\.\s+Topic/)).toHaveCount(0);
  await expect(page.getByText(/^\s*2\.\s+Investigation/)).toHaveCount(0);
});

test('[REQ-channel-030.S2] reorders outputs via mouse drag on handle, keyboard DnD, and row Menu Move up/down', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Reorder Finance',
    niche: 'finance',
    description: 'Reorder test.',
  });

  await openChannelDetail(page, channel.id, 'Reorder Finance');
  // Assembly holds 5 outputs and starts collapsed to 3 rows (REQ-channel-030 M7)
  await expandStep(page, 'Assembly', 2);

  const assemblyStep = page.getByTestId(TID.stepTimelineItem('assembly'));
  const assemblyNames = async () => assemblyStep.getByTestId(TID.outputItemName).allTextContents();

  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail A',
    'Thumbnail B',
    'Shorts',
  ]);

  // 1. Row Menu Move up on Thumbnail B
  const menuId = UI.outputActionsMenu('Thumbnail B');
  await assemblyStep.getByRole(menuId.role, { name: menuId.name }).click();
  await page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }).click();
  await expect(
    page
      .getByTestId(TID.toastItem)
      .filter({ hasText: 'Thumbnail B is now made third in Assembly' })
      .last(),
  ).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail B',
    'Thumbnail A',
    'Shorts',
  ]);

  // 2. Keyboard DnD on Thumbnail A handle (Space, ArrowUp, Space)
  const handleAId = UI.dragOutputHandle('Thumbnail A');
  const handleA = assemblyStep.getByRole(handleAId.role, { name: handleAId.name });
  await handleA.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(
    page
      .getByTestId(TID.toastItem)
      .filter({ hasText: 'Thumbnail A is now made third in Assembly' })
      .last(),
  ).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail A',
    'Thumbnail B',
    'Shorts',
  ]);

  // 3. Mouse drag on Thumbnail B handle onto Thumbnail A handle
  const handleBId = UI.dragOutputHandle('Thumbnail B');
  const handleB = assemblyStep.getByRole(handleBId.role, { name: handleBId.name });
  const boxB = await handleB.boundingBox();
  const boxA = await handleA.boundingBox();
  expect(boxB).not.toBeNull();
  expect(boxA).not.toBeNull();
  await page.mouse.move(boxB!.x + boxB!.width / 2, boxB!.y + boxB!.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxA!.x + boxA!.width / 2, boxA!.y + boxA!.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(
    page
      .getByTestId(TID.toastItem)
      .filter({ hasText: 'Thumbnail B is now made third in Assembly' })
      .last(),
  ).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail B',
    'Thumbnail A',
    'Shorts',
  ]);
});

test('[REQ-channel-027.S3] IconAction tooltips and BadgeButton hover feedback on /channels/$channelId', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Tooltip Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });

  await openChannelDetail(page, created.id, 'Tooltip Channel');

  const colorToggle = page.getByRole(UI.colorSchemeToggle.role, {
    name: UI.colorSchemeToggle.name,
  });
  await colorToggle.hover();
  const tooltip = page.getByRole(UI.tooltipPopup.role);
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('Switch light / dark');
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  const row = outputItem(page, 'Series plan');
  const dragHandle = row.getByRole(UI.dragOutputHandle('Series plan').role, {
    name: UI.dragOutputHandle('Series plan').name,
  });
  await dragHandle.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText(
    'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
  );
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  const actorChip = row.getByTestId(TID.actorChip);
  const restActor = await actorChip.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return {
      cursor: cs.cursor,
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderColor,
    };
  });
  await actorChip.hover();
  await expect
    .poll(async () => {
      const hovered = await actorChip.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return {
          cursor: cs.cursor,
          backgroundColor: cs.backgroundColor,
          borderColor: cs.borderColor,
        };
      });
      return (
        hovered.cursor === 'pointer' &&
        (hovered.backgroundColor !== restActor.backgroundColor ||
          hovered.borderColor !== restActor.borderColor)
      );
    })
    .toBe(true);
});

test('[REQ-channel-027.S4] Popover layers open for output details and custom-field levels and return focus on Esc', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Popover Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });
  await channelsApi.setFieldDefinitions(created.id, 'channel', [
    {
      label: 'Tone',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Calm, plain-English financial tone.',
      givenTo: [],
    },
  ]);

  await openChannelDetail(page, created.id, 'Popover Channel');

  const fieldInfoBtn = page.getByRole(UI.profileFieldInfoButton('Tone').role, {
    name: UI.profileFieldInfoButton('Tone').name,
  });
  await expect(fieldInfoBtn).toBeVisible();
  await fieldInfoBtn.click();
  const fieldPopover = page.getByTestId(TID.infoTipPopover);
  await expect(fieldPopover).toBeVisible();
  await expect(fieldPopover).toContainText('Calm, plain-English financial tone.');
  await page.keyboard.press('Escape');
  await expect(fieldPopover).toBeHidden();
  await expect(fieldInfoBtn).toBeFocused();

  const planInfoBtn = page.getByRole(UI.productionPlanInfoButton.role, {
    name: UI.productionPlanInfoButton.name,
  });
  await planInfoBtn.click();
  const planPopover = page.getByTestId(TID.infoTipPopover);
  await expect(planPopover).toBeVisible();
  await expect(planPopover).toContainText(
    "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.",
  );
  await page.keyboard.press('Escape');
  await expect(planPopover).toBeHidden();
  await expect(planInfoBtn).toBeFocused();
});

test('[REQ-channel-035.S1] [UIC-H4] consequence tooltips and InfoTip triggers open on hover and focus and stay inside viewport', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Explain Ladder Channel',
    niche: 'finance',
    language: 'English',
    description: 'Finance channel.',
  });

  await openChannelDetail(page, created.id, 'Explain Ladder Channel');
  const viewport = page.viewportSize()!;
  const tooltip = page.getByRole(UI.tooltipPopup.role);

  const checks = [
    {
      locator: page.getByRole(UI.colorSchemeToggle.role, { name: UI.colorSchemeToggle.name }),
      label: UI.colorSchemeToggle.name,
      expected: 'Switch light / dark',
    },
    {
      locator: page.getByRole(UI.moreChannelActionsButton.role, {
        name: UI.moreChannelActionsButton.name,
      }),
      label: UI.moreChannelActionsButton.name,
      expected: 'More actions',
    },
    {
      locator: outputItem(page, 'Series plan').getByRole(UI.dragOutputHandle('Series plan').role, {
        name: UI.dragOutputHandle('Series plan').name,
      }),
      label: UI.dragOutputHandle('Series plan').name,
      expected:
        'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
    },
    {
      locator: outputItem(page, 'Script').getByTestId(TID.actorChip),
      label: 'You',
      expected: 'You sign off on this output. Click to let an agent sign off instead.',
    },
    {
      locator: outputItem(page, 'Clippings').getByTestId(TID.actorChip),
      label: 'Agent',
      expected: 'An agent signs off on this output. Click to sign off yourself.',
    },
    {
      locator: stepRow(page, 'script').getByText('Pause for me', { exact: true }),
      label: 'Pause for me',
      expected: 'When Script is done, the episode waits until you approve its outputs.',
    },
    {
      locator: stepRow(page, 'script').getByText('Keep going', { exact: true }),
      label: 'Keep going',
      expected: 'Material starts as soon as Script passes its checks.',
    },
    {
      locator: stepRow(page, 'assembly').getByText('Keep going', { exact: true }),
      label: 'Keep going',
      expected: 'The episode finishes without your final review.',
    },
    {
      locator: page.getByText('AI repairs it', { exact: true }),
      label: 'AI repairs it',
      expected:
        'An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails.',
    },
    {
      locator: page.getByText('I fix it', { exact: true }),
      label: 'I fix it',
      expected: 'The episode stops and waits for you to fix the output by hand.',
    },
  ];

  for (const item of checks) {
    await item.locator.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText(item.expected);
    expect(item.expected).not.toBe(item.label);
    const box = await tooltip.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
  }

  // InfoTip popovers for Production plan and Asked for each series and episode
  const planInfo = page.getByRole(UI.productionPlanInfoButton.role, {
    name: UI.productionPlanInfoButton.name,
  });
  await planInfo.click();
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.",
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toBeHidden();
  await expect(planInfo).toBeFocused();

  const laterInfo = page.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
    name: UI.seriesEpisodeFieldsInfoButton.name,
  });
  await laterInfo.click();
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toBeHidden();
  await expect(laterInfo).toBeFocused();
});

test('[REQ-channel-035.S4] on touch, commit controls explain through their toast and the drag handle explains through long-press', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const created = await channelsApi.create({
    name: 'Touch Explain Channel',
    niche: 'finance',
    language: 'English',
    description: 'Verifies touch explanation ladder.',
  });

  const touchContext = await browser.newContext({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true,
  });
  const touchPage = await touchContext.newPage();

  try {
    await openChannelDetail(touchPage, created.id, 'Touch Explain Channel');
    const toastContaining = (text: string) =>
      touchPage.getByTestId(TID.toastItem).filter({ hasText: text }).last();

    // 1. Tap Keep going on script -> commits and settles exact consequence toast
    await stepRow(touchPage, 'script').getByText('Keep going', { exact: true }).tap();
    await expect(toastContaining('Episodes no longer wait after Script')).toBeVisible();

    // 2. Tap I fix it -> commits and settles exact consequence toast
    await touchPage.getByText('I fix it', { exact: true }).tap();
    await expect(toastContaining('Failed outputs now wait for you')).toBeVisible();

    // 3. Tap Script actor chip -> commits and settles exact consequence toast
    const scriptActorChip = outputItem(touchPage, 'Script').getByTestId(TID.actorChip);
    await scriptActorChip.tap();
    await expect(
      touchPage
        .getByTestId(TID.toastItem)
        .filter({ hasText: /(You now sign off on Script|An agent now signs off on Script)/ })
        .last(),
    ).toBeVisible();

    // 4. Long-press Series plan drag handle without moving -> tooltip opens and plan order unchanged
    const beforeOrder = (await channelsApi.get(created.id)).outputPlan.types.map((t) => t.id);
    const dragHandle = outputItem(touchPage, 'Series plan').getByRole(
      UI.dragOutputHandle('Series plan').role,
      { name: UI.dragOutputHandle('Series plan').name },
    );
    await dragHandle.scrollIntoViewIfNeeded();
    const box = await dragHandle.boundingBox();
    expect(box).not.toBeNull();
    const cx = Math.round(box!.x + box!.width / 2);
    const cy = Math.round(box!.y + box!.height / 2);

    const cdp = await touchContext.newCDPSession(touchPage);
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: cx, y: cy, id: 1 }],
      });
      await touchPage.waitForTimeout(500);
      const tooltip = touchPage.getByRole(UI.tooltipPopup.role);
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toHaveText(
        'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
      );
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    } finally {
      await cdp.detach();
    }

    const afterOrder = (await channelsApi.get(created.id)).outputPlan.types.map((t) => t.id);
    expect(afterOrder).toEqual(beforeOrder);
  } finally {
    await touchContext.close();
  }
});

test('[UIC-B7] OutputRow actions Menu items meet 44px touch target floor below sm', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const mobileCtx = findContext('CTX-06');
  const mobile = await openContextPage(browser, mobileCtx);

  try {
    await openChannelDetail(mobile.page, nominal.channel.id, nominal.channel.name);
    await expandStep(mobile.page, 'Assembly', 2, { tap: true });
    const menuId = UI.outputActionsMenu('Thumbnail B');
    await mobile.page.getByRole(menuId.role, { name: menuId.name }).tap();
    await expect(
      mobile.page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toBeVisible();
    await expectTouchTargets44(
      mobile.page,
      `${formatContext(mobileCtx)} :: OutputRow actions menu open`,
    );
  } finally {
    await mobile.close();
  }
});

test('[UIC-E3] [REQ-channel-014.S2] step review toggle accessible name includes its visible Owner/Auto label (WCAG 2.5.3)', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    const scriptStep = stepRow(session.page, 'script');
    const pauseRadio = scriptStep.getByRole(UI.stepGateRadio('Pause for me').role, {
      name: UI.stepGateRadio('Pause for me').name,
    });
    const keepGoingRadio = scriptStep.getByRole(UI.stepGateRadio('Keep going').role, {
      name: UI.stepGateRadio('Keep going').name,
    });

    await expect(pauseRadio).toBeChecked();
    await expect(pauseRadio).toHaveAccessibleName(/Pause for me/);
    await expect(keepGoingRadio).toHaveAccessibleName(/Keep going/);

    await scriptStep.getByText('Keep going', { exact: true }).click();
    await expect(
      toastContaining(session.page, 'Episodes no longer wait after Script').last(),
    ).toBeVisible();
    await expect(keepGoingRadio).toBeChecked();

    // Salvage sentence SegmentedControl radios also expose label-in-name.
    const aiRadio = session.page.getByRole(UI.salvageOptionRadio('AI repairs it').role, {
      name: UI.salvageOptionRadio('AI repairs it').name,
    });
    const manualRadio = session.page.getByRole(UI.salvageOptionRadio('I fix it').role, {
      name: UI.salvageOptionRadio('I fix it').name,
    });
    await expect(aiRadio).toHaveAccessibleName(/AI repairs it/);
    await expect(manualRadio).toHaveAccessibleName(/I fix it/);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});
