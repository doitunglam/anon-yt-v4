import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  formField,
  newestToast,
  openChannelDetail,
  refetchOnReconnect,
  toastMessage,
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
  await tabA
    .getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name })
    .fill('Renamed Elsewhere');
  await tabA
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('Changed elsewhere.');
  await tabA
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(toastMessage(tabA, 'Saved')).toBeVisible();
  await expect(tabA.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');

  await refetchOnReconnect(tabB, first.id);
  await expect(
    tabB.getByRole(UI.channelDetailNameInput.role, { name: UI.channelDetailNameInput.name }),
  ).toHaveValue('Renamed Elsewhere');
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveValue('Changed elsewhere.');
  await expect(tabB.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');
  // The drafts were never dirty, so nothing is marked as changed behind the editor's back.
  await expect(tabB.getByTestId(TID.changedElsewhereBadge)).toHaveCount(0);

  // ---- 2. A dirty draft survives an unrelated write and a refetch.
  await tabB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('Unsaved draft edit.');
  const topicToggle = UI.toggleStepReviewButton('topic');
  await tabB.getByRole(topicToggle.role, { name: topicToggle.name }).click();
  await expect(toastMessage(tabB, 'Step Topic set to Auto')).toBeVisible();
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveValue('Unsaved draft edit.');

  await tabA
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('Changed again elsewhere.');
  await tabA
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(newestToast(tabA, 'Saved')).toBeVisible();

  await refetchOnReconnect(tabB, first.id);
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveValue('Unsaved draft edit.');
  await expect(
    formField(tabB, UI.channelDetailDescriptionInput.name).getByTestId(TID.changedElsewhereBadge),
  ).toHaveText('Changed elsewhere');
  await expect(tabB.getByRole('heading', { level: 1 })).toHaveText('Renamed Elsewhere');

  // ---- 3. A save trims what the owner typed, and switching channels re-initializes the form.
  await tabB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('  Trimmed after save.  ');
  await tabB
    .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
    .click();
  await expect(newestToast(tabB, 'Saved')).toBeVisible();
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveValue('Trimmed after save.');
  expect((await channelsApi.get(first.id)).description).toBe('Trimmed after save.');

  await openChannelDetail(tabB, second.id, 'Lab Channel');
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveValue('Experiments.');
  await tabB
    .getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    })
    .fill('Unsaved on the second channel.');

  // Going back to the first channel shows its saved description, never the second channel's draft.
  await openChannelDetail(tabB, first.id, 'Renamed Elsewhere');
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).toHaveValue('Trimmed after save.');
  await expect(
    tabB.getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    }),
  ).not.toHaveValue('Unsaved on the second channel.');

  // The second channel was never written: its draft is gone with the page.
  expect((await channelsApi.get(second.id)).description).toBe('Experiments.');
});
