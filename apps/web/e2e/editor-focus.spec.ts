import { UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { openChannelDetail, openEditChannelModal } from './support/app.js';
import { expectFocusNotLost, watchFocusNotLost } from './support/oracles/focus-retained.js';
import { createFinanceChannel, createSeries } from './support/series.js';
import { byId, editSeriesModal, openSeriesDetail } from './support/series-detail.js';

for (const phase of ['pending', 'conflict'] as const) {
  test(`[REQ-channel-023.S8] [UIC-E2] channel save focus during ${phase}`, async ({
    page,
    channelsApi,
  }) => {
    const channel = await channelsApi.create({
      name: 'Focus conflict',
      niche: 'finance',
      description: 'Field definitions.',
    });
    await channelsApi.setFieldDefinitions(channel.id, 'channel', [
      channelsApi.textField('Tagline'),
    ]);
    await openChannelDetail(page, channel.id, 'Focus conflict');
    const modal = await openEditChannelModal(page);
    await modal
      .getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name })
      .click();
    await modal
      .getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
      .last()
      .fill('Closing line');
    await channelsApi.setFieldDefinitions(channel.id, 'channel', [
      channelsApi.textField('Other field'),
    ]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let received!: () => void;
    const arrived = new Promise<void>((resolve) => {
      received = resolve;
    });
    await page.route(`**/channels/${channel.id}/fields/channel`, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      received();
      await held;
      await route.continue();
    });
    const save = modal.getByRole(UI.saveChannelChangesButton.role, {
      name: UI.saveChannelChangesButton.name,
    });
    await save.focus();
    await watchFocusNotLost(page);
    await save.click();
    await arrived;
    if (phase === 'pending') {
      try {
        await expectFocusNotLost(page, save, 'channel save pending');
        await expect(save).toBeFocused();
      } finally {
        release();
      }
      return;
    }
    release();
    const recovery = modal.getByRole(UI.loadLatestFieldsButton.role, {
      name: UI.loadLatestFieldsButton.name,
    });
    await expect(recovery).toBeVisible();
    await expectFocusNotLost(page, recovery, 'channel conflict');
  });
}

test('[REQ-series-ui-004.S7] [UIC-E2] pending series save retains focus', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Series focus');
  const series = await createSeries(request, channel.id, { title: 'Focus series', topic: 'Focus' });
  await openSeriesDetail(page, channel.id, series.id, 'Focus series');
  await byId(page, UI.editSeriesButton).click();
  const modal = editSeriesModal(page);
  await modal
    .getByRole(UI.seriesTitleInput.role, { name: UI.seriesTitleInput.name })
    .fill('Changed title');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let received!: () => void;
  const arrived = new Promise<void>((resolve) => {
    received = resolve;
  });
  await page.route(`**/series/${series.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    received();
    await held;
    await route.continue();
  });
  const save = modal.getByRole('button', { name: 'Save changes' });
  await save.focus();
  await watchFocusNotLost(page);
  await save.click();
  await arrived;
  try {
    await expectFocusNotLost(page, save, 'series save pending');
    await expect(save).toBeFocused();
  } finally {
    release();
  }
});
