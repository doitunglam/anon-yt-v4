import type { Locator, Page, Route } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  channelCard,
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

/**
 * Journey 6 of the Channel test plan (specs/changes/channel/test-plan.md §2): every write on the
 * detail page answers with its pending toast and then its consequence success toast, the owner
 * deletes the channel via the header overflow menu and lands back on the overview, and a second
 * tab that was open on the deleted channel is told `Channel not found` instead of showing it as live.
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
    const pendingToast = page.getByTestId(TID.toastItem).filter({ hasText: pending }).last();
    await expect(pendingToast).toBeVisible();
    await expect(pendingToast).toHaveAttribute('data-status', 'pending');
    release();
    const settledToast = page.getByTestId(TID.toastItem).filter({ hasText: success }).last();
    await expect(settledToast).toBeVisible();
    await expect(settledToast).toHaveAttribute('data-status', 'success');
    // N2: the settled action never leaves its pending toast behind.
    await expect(page.getByTestId(TID.toastItem).filter({ hasText: pending })).toHaveCount(0);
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

  // 1. Step gate change.
  await settleToast(
    tabA,
    `**/channels/${channel.id}/review-map/**`,
    () => selectSegmentedOption(stepRow(tabA, 'script'), UI.stepGateRadio('Keep going')),
    'Updating review map…',
    'Episodes no longer wait after Script',
  );

  // 2. Salvage change (an output-plan write).
  await settleToast(
    tabA,
    `**/channels/${channel.id}/output-plan`,
    () => selectSegmentedOption(tabA, UI.salvageOptionRadio('I fix it')),
    'Saving output plan…',
    'Failed outputs now wait for you',
  );

  // 3. A new series/episode custom field via Edit fields modal.
  await tabA
    .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    })
    .click();
  const modalA = tabA.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
  await expect(modalA).toBeVisible();
  await settleToast(
    tabA,
    `**/channels/${channel.id}/fields/**`,
    async () => {
      await modalA
        .getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name })
        .click();
      await modalA
        .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
        .last()
        .fill('Closing Line');
      await modalA.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }).click();
    },
    'Saving fields…',
    'Series and episode fields saved. New series and episodes ask for them.',
  );
  await tabA.keyboard.press('Escape');
  await expect(modalA).toHaveCount(0);

  // 4. A metadata save and a channel field-value save inside Edit channel modal.
  const editModalA = await openEditChannelModal(tabA);
  await settleToast(
    tabA,
    `**/channels/${channel.id}`,
    async () => {
      await editModalA
        .getByRole(UI.channelDetailDescriptionInput.role, {
          name: UI.channelDetailDescriptionInput.name,
          exact: true,
        })
        .fill('Filings explained, leanly.');
      await editModalA
        .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
        .click();
    },
    'Saving…',
    'Channel saved',
  );
  const detailHeading = UI.channelDetailHeading('Toast Coverage');
  await expect(
    tabA.getByRole(detailHeading.role, { level: 1, name: detailHeading.name }),
  ).toBeVisible();

  const taglineValue = UI.attributeValueInput('Tagline');
  await settleToast(
    tabA,
    `**/channels/${channel.id}/field-values/**`,
    async () => {
      await editModalA
        .getByRole(taglineValue.role, { name: taglineValue.name, exact: true })
        .fill('Not financial advice.');
      await editModalA
        .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
        .click();
    },
    'Saving…',
    'Channel saved',
  );
  await tabA.keyboard.press('Escape');
  await expect(editModalA).toHaveCount(0);

  // 5. Delete via header ⋯ menu -> in-place confirm: the toast, then back to the overview without the channel.
  await settleToast(
    tabA,
    `**/channels/${channel.id}`,
    async () => {
      await tabA
        .getByRole(UI.moreChannelActionsButton.role, { name: UI.moreChannelActionsButton.name })
        .click();
      await tabA
        .getByRole(UI.deleteChannelMenuItem.role, { name: UI.deleteChannelMenuItem.name })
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
      exact: true,
    })
    .fill('Dirty after the delete.');
  await editModalB
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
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
    tabB.getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name }),
  ).toHaveCount(0);
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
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
    tabB.getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name }),
  ).toHaveCount(0);
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveCount(0);
});
