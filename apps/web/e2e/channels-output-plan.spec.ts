import type { ChannelDetail } from '@aio/contract';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import { card, newestToast, outputItem, stepRow, toastMessage } from './support/app.js';
import { expect, test } from './support/fixtures.js';

const STEPS = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;

/** The approver of every output in one step, as `channels.get` reports it. */
function approversOf(channel: ChannelDetail, step: string): string[] {
  return channel.outputPlan.types.filter((type) => type.step === step).map((type) => type.approver);
}

/**
 * Journey 2 of the Channel test plan (specs/changes/channel/test-plan.md §2): the owner shapes the
 * output plan (a custom document output, an approver change, the salvage mode) and walks every step
 * from `Owner` to `Auto` until the channel is full vibe. Every write goes through the real API into
 * Postgres, so the assertions read the server back as well as the page.
 */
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
    page.getByRole(UI.salvageModeSelect.role, { name: UI.salvageModeSelect.name }),
  ).toHaveValue('ai');
  const scriptReview = UI.toggleStepReviewButtonMatch('script');
  await expect(
    stepRow(page, 'script').getByRole(scriptReview.role, { name: scriptReview.name }),
  ).toHaveText('Owner');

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
  await expect(toastMessage(page, 'Output added')).toBeVisible();

  const scriptStep = stepRow(page, 'script');
  await expect(scriptStep.getByText('(5)')).toBeVisible();
  const sponsor = outputItem(page, 'Sponsor Read');
  await expect(sponsor).toBeVisible();
  await expect(sponsor.getByTestId(TID.outputApproverButton)).toHaveText('You');

  // 2. The Script output itself changes to an agent approver ...
  const scriptOutput = outputItem(page, 'Script');
  await scriptOutput.getByTestId(TID.outputApproverButton).click();
  await expect(toastMessage(page, 'Output plan saved')).toBeVisible();
  await expect(scriptOutput.getByTestId(TID.outputApproverButton)).toHaveText('Agent');

  // ... and the channel switches to manual salvage.
  await page
    .getByRole(UI.salvageModeSelect.role, { name: UI.salvageModeSelect.name })
    .selectOption('manual');
  await expect(newestToast(page, 'Output plan saved')).toBeVisible();
  await expect(
    page.getByRole(UI.salvageModeSelect.role, { name: UI.salvageModeSelect.name }),
  ).toHaveValue('manual');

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

  // 3. Toggling the `script` step to Auto approves every output in that step by the agent.
  await stepRow(page, 'script').getByRole(scriptReview.role, { name: scriptReview.name }).click();
  await expect(toastMessage(page, 'Step Script set to Auto')).toBeVisible();
  await expect(
    stepRow(page, 'script').getByRole(scriptReview.role, { name: scriptReview.name }),
  ).toHaveText('Auto');
  await expect(stepRow(page, 'script').getByTestId(TID.outputApproverButton)).toHaveText([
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

  // 4. Toggling the remaining four steps leaves every gate open: the channel is full vibe.
  for (const step of STEPS.filter((id) => id !== 'script')) {
    const stepReview = UI.toggleStepReviewButtonMatch(step);
    const toggle = stepRow(page, step).getByRole(stepReview.role, { name: stepReview.name });
    await expect(toggle).toHaveText('Owner');
    await toggle.click();
    await expect(
      page
        .getByRole(UI.toastRegion.role)
        .getByText(/set to Auto$/)
        .last(),
    ).toBeVisible();
    await expect(toggle).toHaveText('Auto');
  }
  const reviewCard = card(page, UI.outputPlanSectionHeading.name);
  await expect(reviewCard.getByText('Full vibe')).toBeVisible();

  const fullVibe = await channelsApi.get(channel.id);
  expect(fullVibe.reviewMap.fullVibe).toBe(true);
  expect(fullVibe.reviewMap.steps.map((step) => step.mode)).toEqual([
    'auto',
    'auto',
    'auto',
    'auto',
    'auto',
  ]);

  // The badge is the server's answer, not a page-only state: a reload shows it again.
  await page.reload();
  await expect(
    page.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();
  await expect(reviewCard.getByText('Full vibe')).toBeVisible();
  await expect(
    page.getByRole(UI.salvageModeSelect.role, { name: UI.salvageModeSelect.name }),
  ).toHaveValue('manual');
  await expect(page.getByRole('button', { name: /Toggle .* review/ })).toHaveText([
    'Auto',
    'Auto',
    'Auto',
    'Auto',
    'Auto',
  ]);
  await expect(stepRow(page, 'script').getByText('(5)')).toBeVisible();
});
