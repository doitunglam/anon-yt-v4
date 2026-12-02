import type { Page, Route } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  channelCard,
  newestToast,
  openChannelDetail,
  openEditChannelModal,
  refetchOnReconnect,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 6 of the Channel test plan (specs/changes/channel/test-plan.md §2): every write on the
 * detail page answers with its pending toast and then its success toast, the owner deletes the
 * channel and lands back on the overview, and a second tab that was open on the deleted channel is
 * told `Channel not found` instead of showing it as live.
 */
/**
 * The toast that shows `text`, with its pending and success halves answered in order. Both halves
 * are matched whole: a repeated save shows the same message again while the earlier toast is still
 * on screen, and only the newest one is this action's, so neither half can be ambiguous.
 */
async function settleToast(
  page: Page,
  urlPattern: string,
  act: () => Promise<unknown>,
  pending: string,
  success: string,
): Promise<void> {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hold = async (route: Route): Promise<void> => {
    await held;
    await route.continue();
  };

  await page.route(urlPattern, hold);
  try {
    await act();
    const pendingToast = page
      .getByTestId(TID.toastItem)
      .filter({ has: page.getByText(pending, { exact: true }) })
      .last();
    await expect(pendingToast).toBeVisible();
    await expect(pendingToast).toHaveAttribute('data-status', 'pending');
    release();
    await expect(newestToast(page, success)).toBeVisible();
    // N2: the settled action never leaves its pending toast behind.
    await expect(
      page.getByTestId(TID.toastItem).filter({ has: page.getByText(pending, { exact: true }) }),
    ).toHaveCount(0);
  } finally {
    release();
    await page.unroute(urlPattern, hold);
  }
}

test('[REQ-channel-015.S4] [REQ-channel-019.S8] every write toasts pending then success, and a channel deleted elsewhere is not shown as live', async ({
  context,
  page: tabA,
  channelsApi,
}) => {
  // This journey names its channel uniquely: it asserts on the overview list, which also holds the
  // channels other spec files created earlier in the run.
  const channel = await channelsApi.create({
    name: 'Toast Coverage',
    niche: 'finance',
    description: 'Filings explained.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [channelsApi.textField('Tagline')]);
  await channelsApi.setFieldValues(channel.id, { tagline: 'Follow the money' });

  const tabB = await context.newPage();
  await openChannelDetail(tabA, channel.id, 'Toast Coverage');
  await openChannelDetail(tabB, channel.id, 'Toast Coverage');

  // 1. Step review toggle.
  const scriptReview = UI.toggleStepReviewButton('script');
  await settleToast(
    tabA,
    `**/channels/${channel.id}/review-map/**`,
    () => tabA.getByRole(scriptReview.role, { name: scriptReview.name }).click(),
    'Updating review map…',
    'Step Script set to Auto',
  );

  // 2. Salvage change (an output-plan write).
  await settleToast(
    tabA,
    `**/channels/${channel.id}/output-plan`,
    () =>
      tabA
        .getByRole(UI.salvageModeSelect.role, { name: UI.salvageModeSelect.name })
        .selectOption('manual'),
    'Saving output plan…',
    'Output plan saved',
  );

  // 3. A new custom field.
  await tabA
    .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
    .click();
  const modalA = tabA.getByRole(UI.customFieldsModal.role, { name: UI.customFieldsModal.name });
  await expect(modalA).toBeVisible();
  await settleToast(
    tabA,
    `**/channels/${channel.id}/fields/channel`,
    async () => {
      await modalA
        .getByRole(UI.fieldLabelInput.role, { name: UI.fieldLabelInput.name })
        .fill('Disclaimer Tagline');
      await modalA.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }).click();
    },
    'Saving fields…',
    'Fields saved',
  );
  await expect(modalA.getByText('Disclaimer Tagline')).toBeVisible();
  await tabA.keyboard.press('Escape');
  await expect(modalA).toHaveCount(0);

  // 4. A metadata save and a field-value save: one owner click, two writes, one toast each.
  const editModalA = await openEditChannelModal(tabA);
  await settleToast(
    tabA,
    `**/channels/${channel.id}`,
    async () => {
      await editModalA
        .getByRole(UI.channelDetailDescriptionInput.role, {
          name: UI.channelDetailDescriptionInput.name,
        })
        .fill('Filings explained, leanly.');
      await editModalA
        .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
        .click();
    },
    'Saving…',
    'Saved',
  );
  const detailHeading = UI.channelDetailHeading('Toast Coverage');
  await expect(
    tabA.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  const taglineInput = UI.channelCustomFieldInput('Disclaimer Tagline');
  await settleToast(
    tabA,
    `**/channels/${channel.id}/field-values/**`,
    async () => {
      await editModalA
        .getByRole(taglineInput.role, { name: taglineInput.name, exact: true })
        .fill('Not financial advice.');
      await editModalA
        .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
        .click();
    },
    'Saving…',
    'Saved',
  );
  await tabA.keyboard.press('Escape');
  await expect(editModalA).toHaveCount(0);

  // 5. Delete: the toast, then back to the overview without the channel.
  await settleToast(
    tabA,
    `**/channels/${channel.id}`,
    async () => {
      await tabA
        .getByRole(UI.deleteChannelButton.role, { name: UI.deleteChannelButton.name })
        .click();
      await tabA
        .getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name })
        .click();
    },
    'Deleting channel…',
    'Channel deleted',
  );
  await expect(tabA).toHaveURL(/\/channels$/);
  await expect(channelCard(tabA, 'Toast Coverage')).toHaveCount(0);
  expect((await channelsApi.list()).map((summary) => summary.id)).not.toContain(channel.id);

  // 6. The second tab, still open on the deleted channel, is told it is gone: a save answered
  // NOT_FOUND leaves the page showing `Channel not found` with no editors.
  const editModalB = await openEditChannelModal(tabB);
  await editModalB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('Dirty after the delete.');
  await editModalB
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(
    tabB
      .getByRole(UI.toastRegion.role)
      .getByText(/^Save failed: /)
      .last(),
  ).toBeVisible();
  await expect(tabB.getByTestId(TID.channelNotFoundAlert)).toBeVisible();
  await expect(tabB.getByTestId(TID.channelNotFoundAlert)).toContainText('Channel not found');
  await expect(
    tabB.getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name }),
  ).toHaveCount(0);
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveCount(0);

  // And a plain refetch (no draft, no save) reaches the same state.
  const third = await channelsApi.create({
    name: 'Doomed Elsewhere',
    niche: 'custom',
    description: 'Short-lived.',
  });
  await openChannelDetail(tabB, third.id, 'Doomed Elsewhere');
  await channelsApi.remove(third.id);
  await refetchOnReconnect(tabB, third.id);
  await expect(tabB.getByTestId(TID.channelNotFoundAlert)).toBeVisible();
  await expect(tabB.getByTestId(TID.channelNotFoundAlert)).toContainText('Channel not found');
  await expect(
    tabB.getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name }),
  ).toHaveCount(0);
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveCount(0);
});
