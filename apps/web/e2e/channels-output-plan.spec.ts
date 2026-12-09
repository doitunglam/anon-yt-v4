import { Page } from '@playwright/test';
import type { ChannelDetail } from '@aio/contract';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  card,
  clickStepPauseToggle,
  expectStepContinues,
  expectStepPauses,
  expandStep,
  findContext,
  openChannelDetail,
  outputItem,
  refetchOnReconnect,
  selectSegmentedOption,
  stepPauseToggle,
  stepRow,
  toastContaining,
} from './support/app.js';

import { formatContext, openContextPage } from './support/contexts.js';
import {
  expectCardsFitViewport,
  expectNoHoverOnlyLayers,
  expectHoverColourOnly,
  expectRowRhythm,
  expectStepFoldBelowRows,
  expectTouchTargets44,
} from './support/oracles.js';
import { seedNominalProfile } from './support/profiles.js';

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
  await expectStepPauses(page, 'Script');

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
  await expect(toastContaining(page, 'Output created')).toBeVisible();

  const scriptStep = stepRow(page, 'script');
  await expect(scriptStep.getByText('5 outputs')).toHaveCount(0);
  const sponsor = outputItem(page, 'Sponsor Read');
  await expect(sponsor).toBeVisible();
  await expect(sponsor.getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'you');
  await expect(sponsor.getByTestId(TID.actorChip)).toHaveAttribute('aria-label', 'You');
  await expect(sponsor.getByTestId(TID.actorChip)).not.toHaveText(/You/);

  // 2. The Script output itself changes to an agent approver ...
  const scriptOutput = outputItem(page, 'Script');
  await scriptOutput.getByTestId(TID.actorChip).click();
  await expect(toastContaining(page, 'Output saved')).toBeVisible();
  await expect(scriptOutput.getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'agent');
  await expect(scriptOutput.getByTestId(TID.actorChip)).toHaveAttribute('aria-label', 'Agent');
  await expect(scriptOutput.getByTestId(TID.actorChip)).not.toHaveText(/Agent/);

  // ... and the channel switches to manual salvage ("I fix it").
  await selectSegmentedOption(page, UI.salvageOptionRadio('I fix it'));
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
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

  // 3. Unchecking the `script` review switch approves every output in that step by the agent.
  await clickStepPauseToggle(page, 'Script');
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
  await expectStepContinues(page, 'Script');
  await expect(stepRow(page, 'script')).not.toContainText('Continues to Material automatically');
  await expect(stepRow(page, 'script')).not.toContainText('Pauses for your review');
  const scriptActors = stepRow(page, 'script').getByTestId(TID.actorChip);
  await expect(scriptActors).toHaveCount(5);
  for (const actor of await scriptActors.all()) {
    await expect(actor).toHaveAttribute('aria-label', 'Agent');
    await expect(actor.getByTestId(TID.actorRobotIcon)).toBeVisible();
  }
  expect(approversOf(await channelsApi.get(channel.id), 'script')).toEqual([
    'agent',
    'agent',
    'agent',
    'agent',
    'agent',
  ]);

  // 4. Unchecking the remaining four switches leaves every step continuing on its own.
  for (const [step, label] of [
    ['topic', 'Topic'],
    ['investigation', 'Investigation'],
    ['material', 'Material'],
    ['assembly', 'Assembly'],
  ] as const) {
    await expectStepPauses(page, label);
    await clickStepPauseToggle(page, label);
    await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
    await expectStepContinues(page, label);
    await expect(stepRow(page, step)).not.toContainText('Pauses for your review');
  }
  const planCard = card(page, UI.outputPlanSectionHeading.name);
  await expect(planCard.getByText('15 outputs · No review pauses')).toHaveCount(0);
  await expect(planCard.getByText('Full vibe')).toHaveCount(0);
  await expect(stepRow(page, 'assembly')).not.toContainText(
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
  await expect(planCard.getByText('15 outputs · No review pauses')).toHaveCount(0);
  await expect(
    page.getByRole(UI.salvageOptionRadio('I fix it').role, {
      name: UI.salvageOptionRadio('I fix it').name,
    }),
  ).toBeChecked();
  for (const [step, label] of [
    ['topic', 'Topic'],
    ['investigation', 'Investigation'],
    ['script', 'Script'],
    ['material', 'Material'],
    ['assembly', 'Assembly'],
  ] as const) {
    await expectStepContinues(page, label);
    await expect(stepRow(page, step)).not.toContainText('Pauses for your review');
  }
  await expect(stepRow(page, 'script').getByText('5 outputs')).toHaveCount(0);
});

test('[REQ-channel-030.S1] [REQ-channel-036.S1] [REQ-channel-036.S2] [UIC-H2] [UIC-H3] Production plan renders aligned Timeline, gate bands, shared-grid rows, token forms, and #production-plan anchor', async ({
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
    await expect(planCard.getByText('14 outputs · 5 review pauses')).toHaveCount(0);
    await expect(planCard.getByText(/If an output fails its checks/)).toHaveCount(0);
    await expect(planCard.getByText(/who signs off on the output/i)).toHaveCount(0);
    await expect(planCard.getByText(/pipeline waits for your review/i)).toHaveCount(0);
    await expect(planCard.getByText(/^\s*1\.\s+Topic/)).toHaveCount(0);

    // No card drop shadow at rest (REQ-channel-036 N3)
    const cardShadow = await planCard.evaluate((el) => window.getComputedStyle(el).boxShadow);
    expect(cardShadow).toBe('none');

    // Timeline 32px bullet centres vertically on step title line box (±1px)
    for (const step of STEPS) {
      const stepEl = stepRow(page, step);
      await expect(stepEl.getByRole('switch')).toHaveCount(1);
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
    // D12: the row's last column is its two inline actions; the alignment oracle reads the first
    // one (the pencil) where it used to read the row `⋯` menu trigger.
    const expectedActionsX = (await firstRow
      .getByRole('button', { name: /^Edit brief and checks of / })
      .boundingBox())!.x;

    for (let i = 0; i < 14; i += 1) {
      const row = rows.nth(i);
      const gripX = (await row.getByRole('button', { name: /^Reorder / }).boundingBox())!.x;
      const nameX = (await row.getByTestId(TID.outputItemName).boundingBox())!.x;
      const actorX = (await row.getByTestId(TID.actorChip).boundingBox())!.x;
      const actionsX = (await row
        .getByRole('button', { name: /^Edit brief and checks of / })
        .boundingBox())!.x;

      expect(Math.abs(gripX - expectedGripX)).toBeLessThanOrEqual(1);
      expect(Math.abs(nameX - expectedNameX)).toBeLessThanOrEqual(1);
      expect(Math.abs(actorX - expectedActorX)).toBeLessThanOrEqual(1);
      expect(Math.abs(actionsX - expectedActionsX)).toBeLessThanOrEqual(1);

      // The actor is an icon-only marker (D5); the only icon actions are the grip and the two
      // inline row actions, and no row renders a Menu trigger (D11/D12).
      const iconButtonCount = await row.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
        let count = 0;
        let node = walker.nextNode();
        while (node) {
          const elem = node as HTMLElement;
          if (
            elem.tagName === 'BUTTON' &&
            !elem.hasAttribute('data-actor') &&
            (elem.textContent ?? '').trim() === ''
          ) {
            count += 1;
          }
          node = walker.nextNode();
        }
        return count;
      });
      expect(iconButtonCount).toBeLessThanOrEqual(3);
      await expect(row.getByRole('button', { name: /^Actions for / })).toHaveCount(0);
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

    // The accessible actor names map to their user and robot icons in both schemes (D5).
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme')),
        )
        .toBe(scheme);
      const you = outputItem(page, 'Script').getByTestId(TID.actorChip);
      const agent = outputItem(page, 'Clippings').getByTestId(TID.actorChip);
      await expect(you).toHaveAttribute('aria-label', 'You');
      await expect(agent).toHaveAttribute('aria-label', 'Agent');
      await expect(you.getByTestId(TID.actorUserIcon)).toBeVisible();
      await expect(agent.getByTestId(TID.actorRobotIcon)).toBeVisible();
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

  // 1. Reorder Thumbnail B before Thumbnail A by keyboard DnD on its grip (D11: drag only).
  // Thumbnail B is the 4th Assembly row, so expand the step first.
  await expandStep(page, 'Assembly', 2);
  const thumbBHandle = UI.dragOutputHandle('Thumbnail B');
  await page.getByRole(thumbBHandle.role, { name: thumbBHandle.name }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();

  const afterReorder = await channelsApi.get(channel.id);
  const assemblyNames = afterReorder.outputPlan.types
    .filter((t) => t.step === 'assembly')
    .map((t) => t.name);
  expect(assemblyNames).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

  // 2. Remove Shorts with the inline trash icon (D12) -> consequence toast + Undo via CAS
  const shortsTrash = UI.removeOutputButton('Shorts');
  await page.getByRole(shortsTrash.role, { name: shortsTrash.name }).click();

  const removedToast = toastContaining(page, 'Output deleted');
  await expect(removedToast).toBeVisible();
  await expect(outputItem(page, 'Shorts')).toHaveCount(0);
  expect(
    (await channelsApi.get(channel.id)).outputPlan.types.some((t) => t.name === 'Shorts'),
  ).toBe(false);

  await removedToast.getByRole(UI.toastUndoButton.role, { name: UI.toastUndoButton.name }).click();
  await expect(outputItem(page, 'Shorts')).toBeVisible();
  await expect(toastContaining(page, 'Output created')).toBeVisible();
  await expect(toastContaining(page, 'Added Shorts to Assembly')).toHaveCount(0);
  expect(
    (await channelsApi.get(channel.id)).outputPlan.types.some((t) => t.name === 'Shorts'),
  ).toBe(true);

  // 3. Salvage back and forth settles to exact consequence toasts (never bare "Saved")
  await selectSegmentedOption(page, UI.salvageOptionRadio('I fix it'));
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
  await selectSegmentedOption(page, UI.salvageOptionRadio('AI repairs it'));
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();

  // 4. Step review switch back and forth
  await clickStepPauseToggle(page, 'Script');
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
  await clickStepPauseToggle(page, 'Script');
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();

  // 5. Actor toggle back and forth
  await outputItem(page, 'Script').getByTestId(TID.actorChip).click();
  await expect(toastContaining(page, 'Output saved')).toBeVisible();
  await outputItem(page, 'Script').getByTestId(TID.actorChip).click();
  await expect(toastContaining(page, 'Output saved')).toBeVisible();
});

test('[REQ-channel-030.S5] owner edits output brief and checks via the inline pencil modal with dirty-close confirm and CAS persistence', async ({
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

  const scriptPencil = UI.editOutputBriefButton('Script');
  await page.getByRole(scriptPencil.role, { name: scriptPencil.name }).click();

  const dialogId = UI.editOutputModal('Script');
  const modal = page.getByRole(dialogId.role, { name: dialogId.name });
  await expect(modal).toBeVisible();
  await expect(modal.getByText('No changes')).toBeVisible();

  const briefInput = modal.getByRole(UI.outputBriefInput.role, {
    name: UI.outputBriefInput.name,
    exact: true,
  });
  await expect(
    modal.getByRole(UI.outputChecksInput.role, { name: UI.outputChecksInput.name }),
  ).toHaveCount(0);
  const saveBtn = modal.getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });
  await expect(saveBtn).toBeDisabled();

  // Edit Brief and Checks -> Escape prompts in place; Keep editing preserves draft
  await briefInput.fill('Tight 10-minute plain-English script.');
  while ((await modal.getByTestId(TID.checkRow).count()) > 0) {
    const remove = UI.removeCheckButton(1);
    await modal.getByRole(remove.role, { name: remove.name }).click();
  }
  await modal.getByRole(UI.addCheckButton.role, { name: UI.addCheckButton.name }).click();
  const firstCheck = UI.checkInput(1);
  await modal.getByRole(firstCheck.role, { name: firstCheck.name }).fill('Cite primary filing');
  await modal.getByRole(UI.addCheckButton.role, { name: UI.addCheckButton.name }).click();
  const secondCheck = UI.checkInput(2);
  await modal
    .getByRole(secondCheck.role, { name: secondCheck.name })
    .fill('No jargon without definition');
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
  await expect(toastContaining(page, 'Output saved')).toBeVisible();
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
  await page.getByRole(scriptPencil.role, { name: scriptPencil.name }).click();
  await expect(modal).toBeVisible();
  await expect(briefInput).toHaveValue('Tight 10-minute plain-English script.');
  await expect(modal.getByRole(firstCheck.role, { name: firstCheck.name })).toHaveValue(
    'Cite primary filing',
  );
  await expect(modal.getByRole(secondCheck.role, { name: secondCheck.name })).toHaveValue(
    'No jargon without definition',
  );
});

test('[REQ-channel-030.S5] keyboard and mouse reorder of check rows reorders the saved checklist', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Check Order Channel',
    niche: 'finance',
    description: 'Plain-English breakdowns.',
  });

  // Seed three checks in a known order so both reorders start from the same list.
  const seeded = (await channelsApi.get(channel.id)).outputPlan.types.map((type) =>
    type.name === 'Script'
      ? { ...type, checklist: ['First check', 'Second check', 'Third check'] }
      : type,
  );
  await channelsApi.updateOutputPlan(channel.id, seeded);

  await page.goto(`/channels/${channel.id}`);
  const detailHeading = UI.channelDetailHeading('Check Order Channel');
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  const scriptPencil = UI.editOutputBriefButton('Script');
  await page.getByRole(scriptPencil.role, { name: scriptPencil.name }).click();
  const dialogId = UI.editOutputModal('Script');
  const modal = page.getByRole(dialogId.role, { name: dialogId.name });
  await expect(modal).toBeVisible();

  const checkValues = async () => {
    const values: string[] = [];
    for (const position of [1, 2, 3]) {
      const check = UI.checkInput(position);
      values.push(await modal.getByRole(check.role, { name: check.name }).inputValue());
    }
    return values;
  };
  const saveBtn = modal.getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });

  expect(await checkValues()).toEqual(['First check', 'Second check', 'Third check']);

  // 1. Keyboard: ArrowDown on the first grip moves that check one place and keeps focus on it.
  const firstGrip = UI.checkDragHandle(1);
  await modal.getByRole(firstGrip.role, { name: firstGrip.name }).focus();
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(checkValues, { message: 'keyboard reorder of check rows' })
    .toEqual(['Second check', 'First check', 'Third check']);
  const movedGrip = UI.checkDragHandle(2);
  await expect(modal.getByRole(movedGrip.role, { name: movedGrip.name })).toBeFocused();
  await expect(saveBtn).toBeEnabled();

  // 2. Mouse: drag the last check's grip above the first row.
  const thirdGrip = UI.checkDragHandle(3);
  const firstRow = modal.getByTestId(TID.checkRow).first();
  const handleBox = await modal.getByRole(thirdGrip.role, { name: thirdGrip.name }).boundingBox();
  const targetBox = await firstRow.boundingBox();
  expect(handleBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + 4, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(checkValues, { message: 'mouse drag reorder of check rows' })
    .toEqual(['Third check', 'Second check', 'First check']);

  // 3. Save writes the new order to the API through the CAS plan update.
  await saveBtn.click();
  await expect(toastContaining(page, 'Output saved')).toBeVisible();

  const savedScript = (await channelsApi.get(channel.id)).outputPlan.types.find(
    (type) => type.name === 'Script',
  );
  expect(savedScript?.checklist).toEqual(['Third check', 'Second check', 'First check']);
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

  const moreAssembly = UI.showMoreButton;
  const lessAssembly = UI.showLessButton;
  const moreScript = UI.showMoreButton;
  const lessScript = UI.showLessButton;

  // At rest: 5 outputs -> 3 rows + "Show 2 more in Assembly"; 4 -> 3 rows + "Show 1 more in Script"
  await expect(
    stepRow(page, 'assembly').getByRole(moreAssembly.role, {
      name: moreAssembly.name,
      exact: true,
    }),
  ).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toEqual(['Video', 'Package', 'Thumbnail A']);
  await expect(stepRow(page, 'assembly').getByText('5 outputs')).toHaveCount(0);
  await expect(
    stepRow(page, 'script').getByRole(moreScript.role, { name: moreScript.name, exact: true }),
  ).toBeVisible();
  expect(await shownStepNames(page, 'script')).toEqual(['Script', 'Disclaimer', 'Voice-over']);
  // 1-2 outputs: every row shows and no toggle
  for (const step of ['topic', 'investigation', 'material']) {
    await expect(
      stepRow(page, step).getByRole('button', { name: /^Show (more|less)$/ }),
    ).toHaveCount(0);
  }
  await expect(
    stepRow(page, 'assembly').getByRole(lessAssembly.role, {
      name: lessAssembly.name,
      exact: true,
    }),
  ).toHaveCount(0);

  // Expand Assembly only: all five rows, Script keeps its own collapsed state
  await stepRow(page, 'assembly')
    .getByRole(moreAssembly.role, { name: moreAssembly.name, exact: true })
    .click();
  await expect(
    stepRow(page, 'assembly').getByRole(lessAssembly.role, {
      name: lessAssembly.name,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    stepRow(page, 'assembly').getByRole(moreAssembly.role, {
      name: moreAssembly.name,
      exact: true,
    }),
  ).toHaveCount(0);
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
  await expect(
    stepRow(page, 'assembly').getByRole(lessAssembly.role, {
      name: lessAssembly.name,
      exact: true,
    }),
  ).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toHaveLength(5);

  // "Show less in Assembly" collapses back to 3 rows
  await stepRow(page, 'assembly')
    .getByRole(lessAssembly.role, { name: lessAssembly.name, exact: true })
    .click();
  await expect(
    stepRow(page, 'assembly').getByRole(moreAssembly.role, {
      name: moreAssembly.name,
      exact: true,
    }),
  ).toBeVisible();
  expect(await shownStepNames(page, 'assembly')).toEqual(['Video', 'Package', 'Thumbnail A']);

  // Keyboard reorder Thumbnail A down into the hidden 4th index: Assembly expands and Thumbnail A
  // stays visible (D11: drag and keyboard only).
  const thumbAHandle = UI.dragOutputHandle('Thumbnail A');
  await page.getByRole(thumbAHandle.role, { name: thumbAHandle.name }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
  await expect(
    stepRow(page, 'assembly').getByRole(lessAssembly.role, {
      name: lessAssembly.name,
      exact: true,
    }),
  ).toBeVisible();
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
  await expect(toastContaining(page, 'Output created')).toBeVisible();
  await expect(
    stepRow(page, 'script').getByRole(lessScript.role, { name: lessScript.name, exact: true }),
  ).toBeVisible();
  await expect(outputItem(page, 'Sponsor Read')).toBeVisible();
  expect(await shownStepNames(page, 'script')).toContain('Sponsor Read');

  // Collapsed again, the Production plan card stays within 1.2 viewports at 1440x900 (ui-guide §1.4)
  await stepRow(page, 'script')
    .getByRole(lessScript.role, { name: lessScript.name, exact: true })
    .click();
  await stepRow(page, 'assembly')
    .getByRole(lessAssembly.role, { name: lessAssembly.name, exact: true })
    .click();
  await expect(
    stepRow(page, 'script').getByRole(UI.showMoreButton.role, {
      name: UI.showMoreButton.name,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    stepRow(page, 'assembly').getByRole(moreAssembly.role, {
      name: moreAssembly.name,
      exact: true,
    }),
  ).toBeVisible();
  await expectCardsFitViewport(page, '1440x900 Production plan collapsed');
});

test('[REQ-channel-030.S6] the step fold toggle sits below the last visible output row across viewports', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Fold Below Rows',
    niche: 'finance',
    description: 'Verifies the fold toggle sits below the visible rows.',
  });

  for (const vp of [
    { width: 375, height: 667 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ] as const) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(`/channels/${channel.id}`);
    const detailHeading = UI.channelDetailHeading('Fold Below Rows');
    await expect(
      page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
    ).toBeVisible();

    const labelBase = `${vp.width}x${vp.height}`;

    // Collapsed: Script and Assembly fold toggles sit under their three visible rows.
    await expectStepFoldBelowRows(page, `${labelBase} :: script collapsed`, {
      step: 'script',
      toggle: stepRow(page, 'script').getByRole(UI.showMoreButton.role, {
        name: UI.showMoreButton.name,
        exact: true,
      }),
    });
    await expectStepFoldBelowRows(page, `${labelBase} :: assembly collapsed`, {
      step: 'assembly',
      toggle: stepRow(page, 'assembly').getByRole(UI.showMoreButton.role, {
        name: UI.showMoreButton.name,
        exact: true,
      }),
    });

    // Expanded Assembly: `Show less` sits under all five rows, in the same column.
    await expandStep(page, 'Assembly', 2);
    await expectStepFoldBelowRows(page, `${labelBase} :: assembly expanded`, {
      step: 'assembly',
      toggle: stepRow(page, 'assembly').getByRole(UI.showLessButton.role, {
        name: UI.showLessButton.name,
        exact: true,
      }),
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

test('[REQ-channel-030.S2] reorders outputs via mouse drag on the handle and keyboard DnD, never a row menu', async ({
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

  // 1. Keyboard DnD on Thumbnail B's grip (Space, ArrowUp, Space). Reorder is drag and keyboard
  // only (D11), and the row carries no menu with Move up / Move down.
  const handleBId = UI.dragOutputHandle('Thumbnail B');
  await expect(assemblyStep.getByRole('button', { name: /^Actions for / })).toHaveCount(0);
  await assemblyStep.getByRole(handleBId.role, { name: handleBId.name }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Output plan saved' }).last(),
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
    page.getByTestId(TID.toastItem).filter({ hasText: 'Output plan saved' }).last(),
  ).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail A',
    'Thumbnail B',
    'Shorts',
  ]);

  // 3. Mouse drag on Thumbnail B handle onto Thumbnail A handle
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
    page.getByTestId(TID.toastItem).filter({ hasText: 'Output plan saved' }).last(),
  ).toBeVisible();
  expect(await assemblyNames()).toEqual([
    'Video',
    'Package',
    'Thumbnail B',
    'Thumbnail A',
    'Shorts',
  ]);
});

test('[REQ-channel-027.S3] controls use colour-only hover and open no layer', async ({
  page,
  channelsApi,
}) => {
  test.setTimeout(90_000);
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  await expectNoHoverOnlyLayers(page, 'detail controls');
  await expectHoverColourOnly(page, 'detail controls');
  await expect(page.getByTestId(TID.entityStatusBadge)).toBeVisible();
});

test('[REQ-channel-027.S4] field info and plan drawer open on activation and return focus', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  const field = UI.profileFieldInfoButton('Target audience');
  const fieldInfo = page.getByRole(field.role, { name: field.name });
  await fieldInfo.click();
  const popover = page.getByTestId(TID.infoTipPopover);
  await expect(popover).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(fieldInfo).toBeFocused();
  const trigger = page.getByRole(UI.productionPlanInfoButton.role, {
    name: UI.productionPlanInfoButton.name,
  });
  await trigger.click();
  const drawer = page.getByRole(UI.productionPlanExplanationDrawer.role, {
    name: UI.productionPlanExplanationDrawer.name,
  });
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('[REQ-channel-035.S1] [UIC-H4] plan explanation is a single click-activated drawer', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  await openChannelDetail(page, channel.id, channel.name);
  const plan = card(page, UI.outputPlanSectionHeading.name);
  await expect(plan.getByText(/who signs off on the output/i)).toHaveCount(0);
  await page
    .getByRole(UI.productionPlanInfoButton.role, { name: UI.productionPlanInfoButton.name })
    .click();
  const drawer = page.getByRole(UI.productionPlanExplanationDrawer.role, {
    name: UI.productionPlanExplanationDrawer.name,
  });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText(/who signs off/i)).toBeVisible();
  await expect(drawer.getByText(/output fails its checks/i)).toBeVisible();
});

test('[REQ-channel-035.S4] a touch activates the plan explanation drawer', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const { channel } = await seedNominalProfile(channelsApi);
  const session = await openContextPage(browser, findContext('CTX-06'));
  try {
    await openChannelDetail(session.page, channel.id, channel.name);
    await session.page
      .getByRole(UI.productionPlanInfoButton.role, { name: UI.productionPlanInfoButton.name })
      .tap();
    const drawer = session.page.getByRole(UI.productionPlanExplanationDrawer.role, {
      name: UI.productionPlanExplanationDrawer.name,
    });
    await expect(drawer).toBeVisible();
    await session.page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  } finally {
    await session.close();
  }
});

test('[UIC-B7] OutputRow inline edit and remove icons meet the 44px touch target floor below sm', async ({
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
    // D12: the row's two actions are inline icons, so each one is its own 44px thumb target.
    const pencil = UI.editOutputBriefButton('Thumbnail B');
    const trash = UI.removeOutputButton('Thumbnail B');
    await expect(mobile.page.getByRole(pencil.role, { name: pencil.name })).toBeVisible();
    await expect(mobile.page.getByRole(trash.role, { name: trash.name })).toBeVisible();
    await expectTouchTargets44(
      mobile.page,
      `${formatContext(mobileCtx)} :: OutputRow inline actions`,
    );
  } finally {
    await mobile.close();
  }
});

test('[UIC-E3] [REQ-channel-014.S2] step review switch label and salvage radios keep their visible labels in their accessible names (WCAG 2.5.3)', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    const scriptToggle = stepPauseToggle(session.page, 'Script');
    await expectStepPauses(session.page, 'Script');
    await expect(scriptToggle).toHaveAccessibleName('Pause after Script for review');

    await scriptToggle.click();
    await expect(toastContaining(session.page, 'Output plan saved')).toBeVisible();
    await expectStepContinues(session.page, 'Script');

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

test('[REQ-channel-030.S1] [REQ-channel-030.S7] [UIC-G3] each step holds one review switch, whose consequence tooltip names the middle and last step', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const session = await openContextPage(browser, findContext('CTX-10'));

  try {
    const { page } = session;
    await openChannelDetail(page, nominal.channel.id, nominal.channel.name);

    // One `switch` per step and no legacy gate control or band copy anywhere in a step. The plan
    // card keeps its salvage `SegmentedControl` radios, so the gate-radio absence is scoped to steps.
    const plan = card(page, UI.outputPlanSectionHeading.name);
    await expect(plan.getByRole('switch')).toHaveCount(5);
    await expect(plan.getByText('Pauses for your review')).toHaveCount(0);
    await expect(plan.getByText(/Continues to .* automatically/)).toHaveCount(0);
    await expect(plan.getByText('Episode is published without a final review')).toHaveCount(0);
    for (const label of ['Topic', 'Investigation', 'Script', 'Material', 'Assembly']) {
      const step = stepRow(page, label.toLowerCase());
      await expect(step.getByRole('switch')).toHaveCount(1);
      await expect(step.getByRole('radio')).toHaveCount(0);
      await expectStepPauses(page, label);
    }

    // Checked, middle step: the episode waits after Script. Hover is the activation D13 names
    // (hover/focus/touch): a programmatic `focus()` after a pointer click does not match
    // `:focus-visible`, so Mantine's focus tooltip would stay shut and prove nothing.
    await stepPauseToggle(page, 'Script').hover();
    await expect(
      page.getByRole(UI.tooltipPopup.role, {
        name: 'When Script is done, the episode waits until you approve its outputs.',
      }),
    ).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.getByRole(UI.tooltipPopup.role)).toHaveCount(0);

    // Unchecked middle step: Material starts as soon as Script passes its checks.
    await clickStepPauseToggle(page, 'Script');
    await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
    // Park the pointer before re-entering: it still rests on the switch the click landed on, and a
    // `hover()` that never leaves dispatches no `mouseenter`, so Mantine's hover tooltip stays shut.
    await page.mouse.move(0, 0);
    await stepPauseToggle(page, 'Script').hover();
    await expect(
      page.getByRole(UI.tooltipPopup.role, {
        name: 'Material starts as soon as Script passes its checks.',
      }),
    ).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.getByRole(UI.tooltipPopup.role)).toHaveCount(0);

    // Unchecked last step: the episode finishes without a final review.
    await clickStepPauseToggle(page, 'Assembly');
    await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
    await page.mouse.move(0, 0);
    await stepPauseToggle(page, 'Assembly').hover();
    await expect(
      page.getByRole(UI.tooltipPopup.role, {
        name: 'The episode finishes without your final review.',
      }),
    ).toBeVisible();
    await page.mouse.move(0, 0);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[REQ-channel-030.S8] [REQ-channel-014.S4] the review switch persists its mode across reload and rolls back on a rejected write', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const session = await openContextPage(browser, findContext('CTX-10'));

  try {
    const { page } = session;
    await openChannelDetail(page, nominal.channel.id, nominal.channel.name);
    const writeReason = 'Review store rejected the toggle';
    await expectStepPauses(page, 'Script');

    // 1. Persists: unchecked here is unchecked after a reload, and the server agrees.
    await clickStepPauseToggle(page, 'Script');
    await expect(toastContaining(page, 'Output plan saved')).toBeVisible();
    await expectStepContinues(page, 'Script');
    await page.reload();
    await expectStepContinues(page, 'Script');
    const stored = await channelsApi.get(nominal.channel.id);
    expect(stored.reviewMap.steps.find((step) => step.step === 'script')?.mode).toBe('auto');

    // 2. Pending disables the switch, then the rejection restores the server mode.
    let releaseWrite: () => void = () => {};
    const writeHeld = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const rejectRequest = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      await writeHeld;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          defined: false,
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: writeReason,
        }),
      });
    };
    // The rejection is deliberate, so the browser logs its 500 as a console error. Every other
    // error in `session.errors` must still be empty; only this exact request's log is excluded.
    const reviewWriteUrl = `/channels/${nominal.channel.id}/review-map/`;
    await page.route(`**/channels/${nominal.channel.id}/review-map/**`, rejectRequest);
    try {
      await clickStepPauseToggle(page, 'Script');
      await expect(stepPauseToggle(page, 'Script')).toBeDisabled();
      releaseWrite();
      const errorToast = page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem).last();
      await expect(errorToast).toHaveAttribute('data-status', 'error');
      await expect(errorToast).toContainText('Review update failed');
      await expect(errorToast).toContainText(writeReason);
      await expectStepContinues(page, 'Script');
      await expect(stepPauseToggle(page, 'Script')).toBeEnabled();
      expect(
        (await channelsApi.get(nominal.channel.id)).reviewMap.steps.find(
          (step) => step.step === 'script',
        )?.mode,
      ).toBe('auto');
    } finally {
      await page.unroute(`**/channels/${nominal.channel.id}/review-map/**`, rejectRequest);
    }

    const unexpectedErrors = session.errors.filter(
      (error) =>
        !(
          error.startsWith(
            'console.error: Failed to load resource: the server responded with a status of 500',
          ) &&
          (error.includes(reviewWriteUrl) || error.includes('Internal Server Error'))
        ),
    );
    expect(unexpectedErrors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[REQ-channel-030.S1] [UIC-G3] the review switch renders in both colour schemes at 375 and 1440 with no legacy gate control', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [
    findContext('CTX-04'), // 375 dark
    findContext('CTX-06'), // 375 light
    findContext('CTX-10'), // 1440 light
    findContext('CTX-11'), // 1440 dark
  ]) {
    const session = await openContextPage(browser, ctx);
    try {
      const { page } = session;
      await openChannelDetail(page, nominal.channel.id, nominal.channel.name);
      for (const label of ['Topic', 'Investigation', 'Script', 'Material', 'Assembly']) {
        const step = stepRow(page, label.toLowerCase());
        await expect(step.getByRole('switch')).toHaveCount(1);
        await expect(step.getByRole('radio')).toHaveCount(0);
        await expectStepPauses(page, label);
        await expect(stepPauseToggle(page, label)).toBeVisible();
      }
      await expect(
        card(page, UI.outputPlanSectionHeading.name).getByText('Pauses for your review'),
      ).toHaveCount(0);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-030.S9] [UIC-G3] [UIC-H7] step review gate row sits at the bottom of each step with centred dashed-off / solid-yellow-on rule and contrast across viewports and schemes', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(180_000);
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  // Set Topic to auto (off) and keep Script paused (on) so both states render side by side.
  await channelsApi.setStepReview(nominal.channel.id, 'topic', 'auto');

  const viewports = [
    { width: 320, height: 640 },
    { width: 375, height: 667 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ] as const;
  const schemes = ['light', 'dark'] as const;

  const session = await openContextPage(browser, findContext('CTX-10'));
  try {
    const { page } = session;
    await openChannelDetail(page, nominal.channel.id, nominal.channel.name);

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const scheme of schemes) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((nextScheme) => {
          document.documentElement.setAttribute('data-mantine-color-scheme', nextScheme);
        }, scheme);
        const where = `${viewport.width}x${viewport.height} ${scheme}`;

        // Every gate row passes expectRowRhythm (constant height, single line, centred content).
        await expectRowRhythm(page.getByTestId(TID.stepGateRow), {
          label: `${where} :: step gate rows`,
          gaps: false,
        });

        // Placement & header switch-free checks via role+name and registered testids.
        const stepLabels: Record<(typeof STEPS)[number], string> = {
          topic: 'Topic',
          investigation: 'Investigation',
          script: 'Script',
          material: 'Material',
          assembly: 'Assembly',
        };
        for (const stepId of STEPS) {
          const stepLoc = stepRow(page, stepId);
          await expect(
            stepLoc.getByRole('heading', { level: 3, name: stepLabels[stepId] }),
          ).toBeVisible();
          const gateRowLoc = stepLoc.getByTestId(TID.stepGateRow);
          // Exactly one switch in the step and it lives inside the bottom gate row (so 0 in header).
          await expect(stepLoc.getByRole('switch')).toHaveCount(1);
          await expect(gateRowLoc.getByRole('switch')).toHaveCount(1);
        }

        const inspection = await page.evaluate(
          ({ gateRowId, gateRuleId, gateIconId, outputItemId }) => {
            const findStepHeading = (root: Element): Element | null => {
              const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
              let n = w.nextNode();
              while (n) {
                const el = n as Element;
                if (/^H[2-4]$/.test(el.tagName)) return el;
                n = w.nextNode();
              }
              return null;
            };
            const findDisclosure = (root: Element): Element | null => {
              const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
              let n = w.nextNode();
              while (n) {
                const el = n as Element;
                if (
                  el.tagName === 'BUTTON' &&
                  /^(Show more|Show less)$/.test((el.textContent ?? '').trim())
                ) {
                  return el;
                }
                n = w.nextNode();
              }
              return null;
            };
            const parseRgb = (cssColor: string): [number, number, number] => {
              const m = cssColor.match(/rgba?\(([^)]+)\)/);
              if (!m) return [0, 0, 0];
              const [r = 0, g = 0, b = 0] = m[1]!
                .split(',')
                .slice(0, 3)
                .map((n) => Number.parseFloat(n));
              return [r, g, b];
            };
            const relLum = ([r, g, b]: [number, number, number]): number => {
              const ch = [r, g, b].map((v) => {
                const s = v / 255;
                return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
            };
            const contrast = (a: string, b: string): number => {
              const la = relLum(parseRgb(a));
              const lb = relLum(parseRgb(b));
              return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
            };
            const effectiveBg = (el: Element): string => {
              let node: Element | null = el;
              while (node) {
                const bg = window.getComputedStyle(node).backgroundColor;
                if (bg && bg !== 'transparent' && !bg.endsWith(', 0)')) return bg;
                node = node.parentElement;
              }
              return 'rgb(255, 255, 255)';
            };

            const steps = ['topic', 'investigation', 'script', 'material', 'assembly'];
            const problems: string[] = [];
            const gateHeights: number[] = [];

            for (let i = 0; i < steps.length; i += 1) {
              const stepId = steps[i]!;
              const stepEl = document.querySelector(`[data-testid="step-timeline-${stepId}"]`);
              if (!stepEl) {
                problems.push(`${stepId}: missing step element`);
                continue;
              }
              const gateRow = stepEl.querySelector(`[data-testid="${gateRowId}"]`);
              if (!gateRow) {
                problems.push(`${stepId}: missing bottom gate row (${gateRowId})`);
                continue;
              }
              const gateRect = gateRow.getBoundingClientRect();
              gateHeights.push(gateRect.height);

              // Atomic placement check in one frame: below heading, last visible output, and Show more/less; above next step heading.
              const headingEl = findStepHeading(stepEl);
              if (headingEl) {
                const hRect = headingEl.getBoundingClientRect();
                if (gateRect.top < hRect.bottom - 1) {
                  problems.push(
                    `${stepId}: gate row top (${gateRect.top.toFixed(1)}) is above heading bottom (${hRect.bottom.toFixed(1)})`,
                  );
                }
              }
              const outputs = Array.from(
                stepEl.querySelectorAll(`[data-testid="${outputItemId}"]`),
              ).filter((el) => el.getBoundingClientRect().height > 0);
              if (outputs.length > 0) {
                const lastOut = outputs.at(-1)!.getBoundingClientRect();
                if (gateRect.top < lastOut.bottom - 1) {
                  problems.push(
                    `${stepId}: gate row top (${gateRect.top.toFixed(1)}) is above last output bottom (${lastOut.bottom.toFixed(1)})`,
                  );
                }
              }
              const discEl = findDisclosure(stepEl);
              if (discEl) {
                const dRect = discEl.getBoundingClientRect();
                if (gateRect.top < dRect.bottom - 1) {
                  problems.push(
                    `${stepId}: gate row top (${gateRect.top.toFixed(1)}) is above Show more/less bottom (${dRect.bottom.toFixed(1)})`,
                  );
                }
              }
              const nextStepId = steps[i + 1];
              if (nextStepId) {
                const nextStepEl = document.querySelector(
                  `[data-testid="step-timeline-${nextStepId}"]`,
                );
                const nextHeadingEl = nextStepEl ? findStepHeading(nextStepEl) : null;
                if (nextHeadingEl) {
                  const nhRect = nextHeadingEl.getBoundingClientRect();
                  if (gateRect.bottom > nhRect.top + 1) {
                    problems.push(
                      `${stepId}: gate row bottom (${gateRect.bottom.toFixed(1)}) extends past ${nextStepId} heading top (${nhRect.top.toFixed(1)})`,
                    );
                  }
                }
              }

              // Rules on both sides, vertically centred on the switch (±1px).
              const rules = Array.from(gateRow.querySelectorAll(`[data-testid="${gateRuleId}"]`));
              if (rules.length !== 2) {
                problems.push(`${stepId}: expected 2 gate rules, got ${rules.length}`);
                continue;
              }
              const sw = gateRow.querySelector('[role="switch"]');
              const swLabel = sw?.closest('label');
              if (!sw || !swLabel) {
                problems.push(`${stepId}: missing switch inside gate row`);
                continue;
              }
              const swRect = swLabel.getBoundingClientRect();
              const swCenterY = swRect.top + swRect.height / 2;
              for (const [rIdx, rule] of rules.entries()) {
                const rRect = rule.getBoundingClientRect();
                if (rRect.width < 4) {
                  problems.push(`${stepId}: rule[${rIdx}] width ${rRect.width.toFixed(1)}px < 4px`);
                }
                const rCenterY = rRect.top + rRect.height / 2;
                if (Math.abs(rCenterY - swCenterY) > 1.2) {
                  problems.push(
                    `${stepId}: rule[${rIdx}] centre-y (${rCenterY.toFixed(1)}) differs from switch centre-y (${swCenterY.toFixed(1)}) by ${Math.abs(rCenterY - swCenterY).toFixed(1)}px`,
                  );
                }
              }

              // Off vs On visual + contrast assertions.
              const state = gateRow.getAttribute('data-gate');
              const ruleStyle = window.getComputedStyle(rules[0]!);
              const bg = effectiveBg(gateRow);
              const walker = document.createTreeWalker(swLabel, NodeFilter.SHOW_TEXT);
              let labelTextEl: Element | null = null;
              let textNode = walker.nextNode();
              while (textNode) {
                if ((textNode.textContent ?? '').trim() === 'Pause for review') {
                  labelTextEl = textNode.parentElement;
                  break;
                }
                textNode = walker.nextNode();
              }
              const labelStyle = labelTextEl ? window.getComputedStyle(labelTextEl) : null;
              const icon = gateRow.querySelector(`[data-testid="${gateIconId}"]`);

              if (state === 'flow') {
                if (ruleStyle.borderTopStyle !== 'dashed' || ruleStyle.borderTopWidth !== '1px') {
                  problems.push(
                    `${stepId} (off): expected 1px dashed rule, got ${ruleStyle.borderTopWidth} ${ruleStyle.borderTopStyle}`,
                  );
                }
                if (icon) {
                  problems.push(`${stepId} (off): must not render HandPalmIcon when off`);
                }
                if (labelStyle) {
                  const textCr = contrast(labelStyle.color, bg);
                  if (textCr < 4.5) {
                    problems.push(`${stepId} (off): label contrast ${textCr.toFixed(2)}:1 < 4.5:1`);
                  }
                }
              } else if (state === 'pause') {
                if (ruleStyle.borderTopStyle !== 'solid' || ruleStyle.borderTopWidth !== '2px') {
                  problems.push(
                    `${stepId} (on): expected 2px solid rule, got ${ruleStyle.borderTopWidth} ${ruleStyle.borderTopStyle}`,
                  );
                }
                const ruleCr = contrast(ruleStyle.borderTopColor, bg);
                if (ruleCr < 3) {
                  problems.push(
                    `${stepId} (on): warning rule contrast ${ruleCr.toFixed(2)}:1 < 3:1 (${ruleStyle.borderTopColor} on ${bg})`,
                  );
                }
                if (!icon) {
                  problems.push(`${stepId} (on): missing HandPalmIcon when paused`);
                }
                if (labelStyle) {
                  const fw = Number.parseInt(labelStyle.fontWeight, 10);
                  if (fw < 600) {
                    problems.push(`${stepId} (on): label fontWeight ${fw} < 600`);
                  }
                  const textCr = contrast(labelStyle.color, bg);
                  if (textCr < 4.5) {
                    problems.push(`${stepId} (on): label contrast ${textCr.toFixed(2)}:1 < 4.5:1`);
                  }
                }
              } else {
                problems.push(`${stepId}: unexpected data-gate="${state}"`);
              }
            }

            if (gateHeights.length > 1) {
              const baseH = gateHeights[0]!;
              for (let i = 1; i < gateHeights.length; i += 1) {
                if (Math.abs(gateHeights[i]! - baseH) > 1) {
                  problems.push(
                    `gate height mismatch: step ${i} is ${gateHeights[i]!.toFixed(1)}px vs ${baseH.toFixed(1)}px`,
                  );
                }
              }
            }

            return problems;
          },
          {
            gateRowId: TID.stepGateRow,
            gateRuleId: TID.stepGateRule,
            gateIconId: TID.stepGateIcon,
            outputItemId: TID.outputItem,
          },
        );

        expect(inspection, `${where} gate-row invariants`).toEqual([]);
      }
    }

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});
