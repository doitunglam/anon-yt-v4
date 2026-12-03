import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  expandStep,
  formField,
  openChannelDetail,
  openEditChannelModal,
  refetchOnReconnect,
  stepRow,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

/** Locates a `SegmentedControl` radio option by registry role+name and selects it via its visible label. */
async function selectSegmentedOption(
  scope: Page | Locator,
  option: { role: 'radio'; name: string },
): Promise<void> {
  const radio = scope.getByRole(option.role, { name: option.name });
  await expect(radio).toBeAttached();
  await scope.getByText(option.name, { exact: true }).click();
}

/** Newest toast containing `text` (supports title + consequence subtitle inside `TID.toastItem`). */
function toastContaining(page: Page, text: string): Locator {
  return page.getByTestId(TID.toastItem).filter({ hasText: text }).last();
}

/**
 * Journey 4 of the Channel test plan (specs/changes/channel/test-plan.md §2): two tabs of the same
 * channel, with one tab always a step behind. Each write from the stale tab is refused with the
 * server's conflict message, the page then shows the server's state, and a draft the owner is still
 * typing survives every refetch. Two browser pages share one cookie jar but not their React Query
 * caches, which is exactly the "two tabs" situation.
 */
async function dismissToast(page: Page, text: string): Promise<void> {
  const toast = page.getByTestId(TID.toastItem).filter({ hasText: text });
  await expect(toast).toHaveCount(1);
  await toast.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name }).click();
  await expect(toast).toHaveCount(0);
}

test('[REQ-channel-022.S3] [REQ-channel-023.S4] [REQ-channel-019.S4] [REQ-channel-019.S5] stale tabs recover from a plan and a definitions conflict, then save only their own edits', async ({
  context,
  page: tabA,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Filings explained.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    channelsApi.textField('Tagline'),
    channelsApi.textField('Sign-off'),
  ]);
  await channelsApi.setFieldValues(channel.id, {
    tagline: 'Follow the money',
    'sign-off': 'Stay curious',
  });

  const tabB = await context.newPage();
  await openChannelDetail(tabA, channel.id, 'Anon Analyst');
  await openChannelDetail(tabB, channel.id, 'Anon Analyst');

  // ---- 1. Plan conflict: tabA moves `script` to Keep going, tabB then picks `I fix it` on its
  // stale plan. tabB's save is compare-and-set on the plan it read, so the server refuses it.
  const scriptStepA = stepRow(tabA, 'script');
  await expect(
    scriptStepA.getByRole(UI.stepGateRadio('Pause for me').role, {
      name: UI.stepGateRadio('Pause for me').name,
    }),
  ).toBeChecked();
  await selectSegmentedOption(scriptStepA, UI.stepGateRadio('Keep going'));
  await expect(toastContaining(tabA, 'Episodes no longer wait after Script')).toBeVisible();
  await expect(
    scriptStepA.getByRole(UI.stepGateRadio('Keep going').role, {
      name: UI.stepGateRadio('Keep going').name,
    }),
  ).toBeChecked();

  const scriptStepB = stepRow(tabB, 'script');
  await expect(
    scriptStepB.getByRole(UI.stepGateRadio('Pause for me').role, {
      name: UI.stepGateRadio('Pause for me').name,
    }),
  ).toBeChecked();
  await selectSegmentedOption(tabB, UI.salvageOptionRadio('I fix it'));

  const planConflict = toastContaining(tabB, 'Save failed: Output plan changed elsewhere');
  await expect(planConflict).toBeVisible();
  // The page re-reads the server after a refused write: the newest plan is what it shows.
  await expect(
    scriptStepB.getByRole(UI.stepGateRadio('Keep going').role, {
      name: UI.stepGateRadio('Keep going').name,
    }),
  ).toBeChecked();
  await expect(
    tabB.getByRole(UI.salvageOptionRadio('AI repairs it').role, {
      name: UI.salvageOptionRadio('AI repairs it').name,
    }),
  ).toBeChecked();
  // Script holds 4 outputs and starts collapsed to 3 rows (REQ-channel-030 M7): expand to verify all 4 chips.
  await expandStep(tabB, 'Script', 1);
  await expect(scriptStepB.getByTestId(TID.actorChip)).toHaveText([
    'Agent',
    'Agent',
    'Agent',
    'Agent',
  ]);

  const afterPlan = await channelsApi.get(channel.id);
  expect(afterPlan.outputPlan.salvage).toBe('ai');
  expect(
    afterPlan.outputPlan.types
      .filter((type) => type.step === 'script')
      .map((type) => type.approver),
  ).toEqual(['agent', 'agent', 'agent', 'agent']);
  await dismissToast(tabB, 'Save failed: Output plan changed elsewhere');

  // ---- 2. Definitions conflict: another tab relabels the channel field `Tagline` to `Motto`,
  // then tabB (still holding `Tagline` as its base) adds a new field inside Edit channel and saves.
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    { ...channelsApi.textField('Motto'), key: 'tagline' },
    { ...channelsApi.textField('Sign-off'), key: 'sign-off' },
  ]);
  const staleEditModalB = await openEditChannelModal(tabB);
  const taglineValueId = UI.attributeValueInput('Tagline');
  await expect(
    staleEditModalB.getByRole(taglineValueId.role, { name: taglineValueId.name, exact: true }),
  ).toBeVisible();

  await staleEditModalB
    .getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name })
    .click();
  const fieldNameInputs = staleEditModalB.getByRole(UI.attributeNameInput.role, {
    name: UI.attributeNameInput.name,
  });
  await fieldNameInputs.last().fill('Sign-off 2');
  await staleEditModalB
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();

  const conflictAlert = staleEditModalB.getByRole(UI.fieldsChangedAlert.role, {
    name: UI.fieldsChangedAlert.name,
  });
  await expect(conflictAlert).toBeVisible();
  await expect(
    conflictAlert.getByRole(UI.loadLatestFieldsButton.role, {
      name: UI.loadLatestFieldsButton.name,
    }),
  ).toBeVisible();
  await expect(tabB.getByTestId(TID.toastItem).filter({ hasText: 'Save failed' })).toHaveCount(0);
  // The page re-reads: it shows `Motto` (not `Tagline`), and the new field draft stays in the table.
  await expect
    .poll(async () =>
      fieldNameInputs.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
    )
    .toEqual(expect.arrayContaining(['Motto', 'Sign-off', 'Sign-off 2']));
  await expect
    .poll(async () =>
      fieldNameInputs.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
    )
    .not.toContain('Tagline');

  await tabB.keyboard.press('Escape');
  await staleEditModalB
    .getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name })
    .click();
  await expect(staleEditModalB).toHaveCount(0);

  const afterDefinitions = await channelsApi.get(channel.id);
  expect(
    afterDefinitions.fieldDefinitions
      .filter((definition) => definition.level === 'channel' && !definition.removed)
      .map((definition) => `${definition.key}:${definition.label}:${definition.removed}`),
  ).toEqual(['tagline:Motto:false', 'sign-off:Sign-off:false']);

  // ---- 3. Concurrent metadata edit: tabB has an unsaved description, tabA saves a new
  // description and name. After tabB refetches, its draft and the `Changed elsewhere` badge stay,
  // while the clean name input follows the server.
  const editModalB = await openEditChannelModal(tabB);
  const editModalA = await openEditChannelModal(tabA);
  await editModalB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('My draft.');
  await editModalA
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('Their version.');
  await editModalA
    .getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name })
    .fill('Renamed Elsewhere');
  await editModalA
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(toastContaining(tabA, 'Channel saved')).toBeVisible();
  await expect(tabA.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');

  await refetchOnReconnect(tabB, channel.id);
  await expect(
    editModalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('My draft.');
  await expect(
    formField(tabB, UI.channelDetailDescriptionInput.name).getByTestId(TID.changedElsewhereBadge),
  ).toHaveText('Changed elsewhere');
  await expect(
    editModalB.getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name }),
  ).toHaveValue('Renamed Elsewhere');
  await expect(
    formField(tabB, UI.channelDetailNameInput.name).getByTestId(TID.changedElsewhereBadge),
  ).toHaveCount(0);
  await expect(tabB.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');

  // ---- 4. The save from tabB sends only its two dirty inputs; the other tab's name and the
  // channel field it did not touch are preserved on the server.
  const mottoValueId = UI.attributeValueInput('Motto');
  await editModalB
    .getByRole(mottoValueId.role, { name: mottoValueId.name, exact: true })
    .fill('My tagline');
  await channelsApi.setFieldValues(channel.id, { 'sign-off': 'Their sign-off' });

  const saveRequest = tabB.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().endsWith(`/channels/${channel.id}`),
  );
  await editModalB
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  const patch = await saveRequest;
  expect(JSON.parse(patch.postData() ?? '{}')).toEqual({ description: 'My draft.' });

  await expect(toastContaining(tabB, 'Channel saved')).toBeVisible();
  await expect(
    editModalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('My draft.');
  await expect(
    formField(tabB, UI.channelDetailDescriptionInput.name).getByTestId(TID.changedElsewhereBadge),
  ).toHaveCount(0);

  const afterSave = await channelsApi.get(channel.id);
  expect(afterSave.name).toBe('Renamed Elsewhere');
  expect(afterSave.description).toBe('My draft.');
  expect(afterSave.channelFieldValues).toEqual({
    tagline: 'My tagline',
    'sign-off': 'Their sign-off',
  });
});

test("[REQ-channel-019.S12] a field definitions conflict offers Load latest fields and keeps the owner's edits", async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Conflict Rebase Desk',
    niche: 'finance',
    description: 'Verifies Load latest fields recovery after a definitions conflict.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    channelsApi.textField('Tagline'),
    channelsApi.textField('Sign-off'),
  ]);
  await channelsApi.setFieldValues(channel.id, {
    tagline: 'Follow the money',
    'sign-off': 'Stay curious',
  });

  await openChannelDetail(page, channel.id, 'Conflict Rebase Desk');
  const modal = await openEditChannelModal(page);

  // Edit Tagline and Sign-off values, and add new row Closing line with Value Calm
  const taglineVal = modal.getByRole(UI.attributeValueInput('Tagline').role, {
    name: UI.attributeValueInput('Tagline').name,
    exact: true,
  });
  await taglineVal.fill('New tagline');

  const signOffVal = modal.getByRole(UI.attributeValueInput('Sign-off').role, {
    name: UI.attributeValueInput('Sign-off').name,
    exact: true,
  });
  await signOffVal.fill('Bye for now');

  await modal
    .getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name })
    .click();
  const nameInputs = modal.getByRole(UI.attributeNameInput.role, {
    name: UI.attributeNameInput.name,
  });
  await nameInputs.last().fill('Closing line');
  const closingLineVal = modal.getByRole(UI.attributeValueInput('Closing line').role, {
    name: UI.attributeValueInput('Closing line').name,
    exact: true,
  });
  await closingLineVal.fill('Calm');

  // Another tab (no refetch here) removes Sign-off and adds Sponsor policy
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    { ...channelsApi.textField('Tagline'), key: 'tagline' },
    channelsApi.textField('Sponsor policy'),
  ]);

  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();

  const alert = modal.getByRole(UI.fieldsChangedAlert.role, {
    name: UI.fieldsChangedAlert.name,
  });
  await expect(alert).toBeVisible();
  const loadLatestBtn = alert.getByRole(UI.loadLatestFieldsButton.role, {
    name: UI.loadLatestFieldsButton.name,
  });
  await expect(loadLatestBtn).toBeVisible();
  await expect(taglineVal).toHaveValue('New tagline');
  await expect
    .poll(async () =>
      nameInputs.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
    )
    .toContain('Closing line');

  // Clicking Load latest fields rebases the table and clears the Alert
  await loadLatestBtn.click();
  await expect(alert).toHaveCount(0);

  await expect
    .poll(async () =>
      nameInputs.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
    )
    .toEqual(['Tagline', 'Sponsor policy', 'Closing line']);
  await expect(taglineVal).toHaveValue('New tagline');
  await expect(modal.getByTestId(TID.attributeRow).nth(0)).toHaveAttribute('data-state', 'changed');
  await expect(closingLineVal).toHaveValue('Calm');
  await expect(modal.getByTestId(TID.attributeRow).nth(2)).toHaveAttribute('data-state', 'new');

  // Saving again sends latest baseDefinitions and succeeds
  const defsReq = page.waitForRequest(
    (req) => req.method() === 'PUT' && req.url().includes(`/channels/${channel.id}/fields/channel`),
  );
  await modal
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  const reqPayload = JSON.parse((await defsReq).postData() ?? '{}') as {
    baseDefinitions?: Array<{ key: string; removed: boolean }>;
  };
  expect(reqPayload.baseDefinitions).toContainEqual(
    expect.objectContaining({ key: 'sponsor-policy', removed: false }),
  );
  expect(reqPayload.baseDefinitions).toContainEqual(
    expect.objectContaining({ key: 'sign-off', removed: true }),
  );

  await expect(toastContaining(page, 'Channel saved')).toBeVisible();

  const stored = await channelsApi.get(channel.id);
  expect(
    stored.fieldDefinitions.filter((d) => d.level === 'channel' && !d.removed).map((d) => d.key),
  ).toEqual(['tagline', 'sponsor-policy', 'closing-line']);
  expect(stored.fieldDefinitions.find((d) => d.key === 'sign-off')?.removed).toBe(true);
  expect(await channelsApi.getFieldValues(channel.id)).toMatchObject({
    values: {
      tagline: 'New tagline',
      'closing-line': 'Calm',
      'sign-off': 'Stay curious',
    },
  });
});
