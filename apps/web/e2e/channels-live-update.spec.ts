import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import {
  formField,
  openChannelDetail,
  openEditChannelModal,
  refetchOnReconnect,
  stepRow,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 5 of the Channel test plan (specs/changes/channel/test-plan.md §2): the live-update
 * journey. Another tab changes a channel while this one is open; a clean editor follows the server,
 * a dirty draft keeps exactly what the owner typed, and switching channels never leaks one
 * channel's draft into another.
 *
 * The refetch is the app's own: the browser reports the connection came back and TanStack Query
 * refetches the active channels query (`refetchOnReconnect`, its default). No test-only hook and no
 * reload is involved, so what is exercised here is the production path.
 */
test('[REQ-channel-019.S1] [REQ-channel-019.S2] [REQ-channel-019.S3] a clean editor follows the server, a dirty draft survives, and switching channels re-initializes the form', async ({
  context,
  page: tabA,
  channelsApi,
}) => {
  const first = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Filings explained.',
  });
  const second = await channelsApi.create({
    name: 'Lab Channel',
    niche: 'custom',
    description: 'Experiments.',
  });

  const tabB = await context.newPage();
  await openChannelDetail(tabA, first.id, 'Anon Analyst');
  await openChannelDetail(tabB, first.id, 'Anon Analyst');

  // ---- 1. Another tab renames and re-describes the channel; this tab's clean editor follows.
  const modalA = await openEditChannelModal(tabA);
  await modalA
    .getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name })
    .fill('Renamed Elsewhere');
  await modalA
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('Changed elsewhere.');
  await modalA
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    tabA.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await expect(
    modalA.getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name }),
  ).toBeDisabled();
  await expect(tabA.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');

  let modalB = await openEditChannelModal(tabB);
  await refetchOnReconnect(tabB, first.id);
  await expect(
    modalB.getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name }),
  ).toHaveValue('Renamed Elsewhere');
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('Changed elsewhere.');
  await expect(tabB.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');
  // The drafts were never dirty, so nothing is marked as changed behind the editor's back.
  await expect(modalB.getByTestId(TID.changedElsewhereBadge)).toHaveCount(0);

  // ---- 2. A dirty draft survives an unrelated write and a refetch.
  await modalB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('Unsaved draft edit.');
  await channelsApi.setStepReview(first.id, 'topic', 'auto');
  await refetchOnReconnect(tabB, first.id);
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('Unsaved draft edit.');

  await modalA
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('Changed again elsewhere.');
  await modalA
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    tabA.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await expect(
    modalA.getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name }),
  ).toBeDisabled();

  await refetchOnReconnect(tabB, first.id);
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('Unsaved draft edit.');
  await expect(
    formField(tabB, UI.channelDetailDescriptionInput.name).getByTestId(TID.changedElsewhereBadge),
  ).toHaveText('Changed elsewhere');
  await expect(tabB.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');

  // ---- 3. A save trims what the owner typed, and switching channels re-initializes the form.
  await modalB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('  Trimmed after save.  ');
  await modalB
    .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
    .click();
  await expect(
    tabB.getByTestId(TID.toastItem).filter({ hasText: 'Channel saved' }).last(),
  ).toBeVisible();
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('Trimmed after save.');
  expect((await channelsApi.get(first.id)).description).toBe('Trimmed after save.');
  await tabB.keyboard.press('Escape');
  await expect(modalB).toHaveCount(0);
  const keepGoing = UI.stepGateRadio('Keep going');
  await expect(
    stepRow(tabB, 'topic').getByRole(keepGoing.role, { name: keepGoing.name }),
  ).toBeChecked();

  await openChannelDetail(tabB, second.id, 'Lab Channel');
  modalB = await openEditChannelModal(tabB);
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('Experiments.');
  await modalB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    })
    .fill('Unsaved on the second channel.');

  // Going back to the first channel shows its saved description, never the second channel's draft.
  await openChannelDetail(tabB, first.id, 'Renamed Elsewhere');
  modalB = await openEditChannelModal(tabB);
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).toHaveValue('Trimmed after save.');
  await expect(
    modalB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
      exact: true,
    }),
  ).not.toHaveValue('Unsaved on the second channel.');

  // The second channel was never written: its draft is gone with the page.
  expect((await channelsApi.get(second.id)).description).toBe('Experiments.');
});
