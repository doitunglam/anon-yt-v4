import type { ChannelDetail } from '@aio/contract';
import { outputItem, stepRow } from './support/app.js';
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
  await expect(page.getByRole('heading', { level: 1, name: 'Anon Analyst' })).toBeVisible();
  await expect(page.getByLabel('Salvage')).toHaveValue('ai');
  await expect(
    stepRow(page, 'script').getByRole('button', { name: 'Toggle script review' }),
  ).toHaveText('Owner');

  // 1. Add a `document` output called `Sponsor Read` to the script step, approved by the owner.
  await page.getByRole('button', { name: 'Add output' }).click();
  await page.getByLabel('Output name').fill('Sponsor Read');
  await page.getByLabel('Kind', { exact: true }).selectOption('document');
  // A `document` kind belongs to no fixed step, so the step stays the owner's to choose.
  await expect(page.getByLabel('Step')).toBeEnabled();
  await page.getByLabel('Step').selectOption('script');
  await page.getByLabel('Approver').selectOption('owner');
  await page.getByLabel('Brief').fill('A sponsor-facing summary of the episode.');
  await page.getByRole('button', { name: 'Save new output' }).click();
  await expect(page.getByRole('status').getByText('Output added')).toBeVisible();

  const scriptStep = stepRow(page, 'script');
  await expect(scriptStep.getByText('(5)')).toBeVisible();
  const sponsor = outputItem(page, 'Sponsor Read');
  await expect(sponsor).toBeVisible();
  await expect(sponsor.getByRole('button', { name: 'You' })).toBeVisible();

  // 2. The Script output itself changes to an agent approver ...
  const scriptOutput = outputItem(page, 'Script');
  await scriptOutput.getByRole('button', { name: 'You' }).click();
  await expect(page.getByRole('status').getByText('Output plan saved')).toBeVisible();
  await expect(scriptOutput.getByRole('button', { name: 'Agent' })).toBeVisible();

  // ... and the channel switches to manual salvage.
  await page.getByLabel('Salvage').selectOption('manual');
  await expect(page.getByRole('status').getByText('Output plan saved').last()).toBeVisible();
  await expect(page.getByLabel('Salvage')).toHaveValue('manual');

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
  await stepRow(page, 'script').getByRole('button', { name: 'Toggle script review' }).click();
  await expect(page.getByRole('status').getByText('Step Script set to Auto')).toBeVisible();
  await expect(
    stepRow(page, 'script').getByRole('button', { name: 'Toggle script review' }),
  ).toHaveText('Auto');
  await expect(stepRow(page, 'script').locator('.status-badge--btn')).toHaveText([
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
    const toggle = stepRow(page, step).getByRole('button', { name: `Toggle ${step} review` });
    await expect(toggle).toHaveText('Owner');
    await toggle.click();
    await expect(
      page
        .getByRole('status')
        .getByText(/set to Auto$/)
        .last(),
    ).toBeVisible();
    await expect(toggle).toHaveText('Auto');
  }
  const reviewCard = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Outputs & Review Map' }) });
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
  await expect(page.getByRole('heading', { level: 1, name: 'Anon Analyst' })).toBeVisible();
  await expect(reviewCard.getByText('Full vibe')).toBeVisible();
  await expect(page.getByLabel('Salvage')).toHaveValue('manual');
  await expect(page.getByRole('button', { name: /Toggle .* review/ })).toHaveText([
    'Auto',
    'Auto',
    'Auto',
    'Auto',
    'Auto',
  ]);
  await expect(stepRow(page, 'script').getByText('(5)')).toBeVisible();
});
