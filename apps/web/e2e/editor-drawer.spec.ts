import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import {
  clearToasts,
  drawerEntered,
  openChannelDetail,
  openEditChannelModal,
} from './support/app.js';
import { expect, test } from './support/fixtures.js';
import {
  expectToastsClearOfDialog,
  expectReflow,
  expectModalFooterVisible,
  expectNoInnerScrollbars,
  expectTouchTargets44,
} from './support/oracles.js';
import { seedPlaybookNominalProfile } from './support/playbook-profiles.js';
import { seedNominalProfile } from './support/profiles.js';
import { seedVideoProfile } from './support/video-profiles.js';
import { apiUrl, createFinanceChannel, createSeries, toast } from './support/series.js';
import {
  byId,
  editSeriesModal,
  expectSeriesStatus,
  generatePlan,
  openSeriesDetail,
} from './support/series-detail.js';

async function raiseSaveError(page: Page, dialog: Locator, channelId: string): Promise<void> {
  await page.route(`**/channels/${channelId}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: 'Drawer save refused' }),
    });
  });
  await byId(dialog, UI.channelDetailDescriptionInput).fill('Draft for toast clearance');
  await byId(dialog, UI.saveChannelChangesButton).click();
  await expect(
    page.getByTestId(TID.toastItem).filter({ hasText: 'Drawer save refused' }),
  ).toBeVisible();
}

async function discardEditor(page: Page, dialog: Locator, channelId: string): Promise<void> {
  await page.keyboard.press('Escape');
  await byId(dialog, UI.discardChangesButton).click();
  await expect(dialog).toBeHidden();
  await page.unroute(`**/channels/${channelId}`);
}

async function editor(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name, exact: true }).click();
  return page.getByRole('dialog', { name, exact: true });
}

test('[REQ-channel-041.S1] entrance moves from the right and accepts keyboard immediately', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({ name: 'Motion drawer', niche: 'finance' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openChannelDetail(page, channel.id, channel.name);
  const opener = page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });
  await opener.evaluate((button) => {
    button.addEventListener(
      'click',
      () => {
        const samples: Array<{
          x: number;
          right: number;
          time: number;
          focused: boolean;
          transform: string;
          overlayOpacity: number;
        }> = [];
        (window as Window & { drawerSamples?: typeof samples }).drawerSamples = samples;
        (window as Window & { drawerDone?: boolean }).drawerDone = false;
        const sample = (time: number) => {
          const dialog = document.querySelector('[role="dialog"][aria-labelledby]');
          if (dialog) {
            const rect = dialog.getBoundingClientRect();
            samples.push({
              x: rect.x,
              right: rect.right,
              time,
              focused: dialog.contains(document.activeElement),
              transform: getComputedStyle(dialog).transform,
              overlayOpacity: Number(
                getComputedStyle(document.elementFromPoint(2, innerHeight / 2) ?? document.body)
                  .opacity,
              ),
            });
            if (getComputedStyle(dialog).transform === 'none') {
              (window as Window & { drawerDone?: boolean }).drawerDone = true;
              return;
            }
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      { once: true },
    );
  });
  await opener.click();
  const dialog = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
  await page.keyboard.press('Tab');
  const tabDuringEntrance = await dialog.evaluate((el) =>
    el.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'),
  );
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await drawerEntered(dialog);
  await page.waitForFunction(
    () => (window as Window & { drawerDone?: boolean }).drawerDone === true,
  );
  const samples = await page.evaluate(
    () =>
      (
        window as Window & {
          drawerSamples?: Array<{
            x: number;
            right: number;
            time: number;
            focused: boolean;
            transform: string;
            overlayOpacity: number;
          }>;
        }
      ).drawerSamples ?? [],
  );
  expect(samples.length, 'drawer must move over multiple rendered frames').toBeGreaterThan(2);
  expect(
    new Set(samples.map((sample) => sample.transform)).size,
    'computed slide transform changes',
  ).toBeGreaterThan(1);
  expect(samples[0]!.x, 'first frame begins at its right edge').toBeGreaterThan(
    samples.at(-1)!.x + 10,
  );
  expect(samples[0]!.x, 'first frame starts near the viewport edge').toBeGreaterThan(1340);
  expect(samples[0]!.overlayOpacity, 'overlay fades in with drawer').toBeLessThan(
    samples.at(-1)!.overlayOpacity,
  );
  expect(samples.at(-1)!.right).toBeCloseTo(1440, 0);
  expect(samples.at(-1)!.time - samples[0]!.time).toBeGreaterThanOrEqual(150);
  const visible = samples.filter((sample) => sample.x < 1440);
  expect(visible.length, 'the entrance is seen on screen').toBeGreaterThan(2);
  expect(
    visible.filter((sample) => !sample.focused),
    'focus is inside from the first frame that shows any part of the drawer',
  ).toEqual([]);
  expect(tabDuringEntrance, 'Tab is handled before entrance ends').toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await opener.click();
  expect(
    await dialog.evaluate((el) =>
      el.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'),
    ),
    'Escape is sent before the reopened drawer finishes entering',
  ).toBe(true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('[REQ-channel-041.S2] reduced motion removes drawer transitions', async ({
    page,
    channelsApi,
  }) => {
    const channel = await channelsApi.create({ name: 'Reduced motion drawer', niche: 'finance' });
    await openChannelDetail(page, channel.id, channel.name);
    const dialog = await editor(page, 'Edit channel');
    await expect(dialog).toBeVisible();
    const durations = await dialog.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .map((animation) => Number(animation.effect?.getComputedTiming().duration ?? 0)),
    );
    expect(durations.every((duration) => duration === 0)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await byId(page, UI.productionPlanInfoButton).click();
    const explanation = byId(page, UI.productionPlanExplanationDrawer);
    await expect(explanation).toBeVisible();
    expect(
      await explanation.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0);
    await page.keyboard.press('Escape');
    await expect(explanation).toBeHidden();

    const mainBounds = await page.getByRole('main').boundingBox();
    await byId(page, UI.askAssistantButton).click();
    const assistant = byId(page, UI.assistantPanel);
    await expect(assistant).toBeVisible();
    expect(
      await assistant.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0);
    expect(await page.getByRole('main').boundingBox()).toEqual(mainBounds);
    await byId(page, UI.assistantCloseButton).click();
    await expect(assistant).toBeHidden();
  });
});

test('[REQ-channel-041.S3] phone editor is a bottom sheet with visible footer', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({ name: 'Phone drawer', niche: 'finance' });
  await channelsApi.setFieldDefinitions(
    channel.id,
    'channel',
    Array.from({ length: 15 }, (_, index) => channelsApi.textField(`Phone field ${index}`)),
  );
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 667 });
    await openChannelDetail(page, channel.id, channel.name);
    const dialog = await editor(page, 'Edit channel');
    await drawerEntered(dialog);
    await raiseSaveError(page, dialog, channel.id);
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeCloseTo(0, 0);
    expect(box!.width).toBeCloseTo(width, 0);
    expect(box!.y, 'bottom sheet leaves page visible above').toBeGreaterThan(0);
    expect(box!.y + box!.height).toBeCloseTo(667, 0);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    const pageScroll = await page.evaluate(() => window.scrollY);
    const lastField = byId(dialog, UI.attributeValueInput('Phone field 14'));
    await lastField.focus();
    await expect(lastField).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
    await expectModalFooterVisible(page, `drawer at ${width}px`);
    await expectNoInnerScrollbars(page, `drawer at ${width}px`);
    await expectReflow(page, `drawer at ${width}px`);
    await expectToastsClearOfDialog(page, `drawer at ${width}px`);
    await discardEditor(page, dialog, channel.id);
  }
});

test('[REQ-channel-041.S4] successful channel and series edits close and restore focus', async ({
  page,
  request,
  channelsApi,
}) => {
  const channel = await channelsApi.create({ name: 'Drawer save', niche: 'finance' });
  await openChannelDetail(page, channel.id, channel.name);
  const channelOpener = page.getByRole(UI.editChannelButton.role, {
    name: UI.editChannelButton.name,
  });
  const channelDialog = await openEditChannelModal(page);
  await byId(channelDialog, UI.channelDetailDescriptionInput).fill('Saved from drawer');
  await byId(channelDialog, UI.saveChannelChangesButton).click();
  await expect(channelDialog).toBeHidden();
  await expect(channelOpener).toBeFocused();
  await expect(toast(page, 'Channel saved')).toBeVisible();

  const seriesChannel = await createFinanceChannel(request, 'Drawer series');
  const series = await createSeries(request, seriesChannel.id, { title: 'Drawer series title' });
  await openSeriesDetail(page, seriesChannel.id, series.id, 'Drawer series title');
  const seriesOpener = byId(page, UI.editSeriesButton);
  await seriesOpener.click();
  const seriesDialog = editSeriesModal(page);
  await byId(seriesDialog, UI.seriesTitleInput).fill('Saved series title');
  await byId(seriesDialog, UI.saveSeriesChangesButton).click();
  await expect(seriesDialog).toBeHidden();
  await expect(seriesOpener).toBeFocused();
  await expect(toast(page, 'Series saved')).toBeVisible();
});

test('[REQ-channel-041.S5] desktop editors dock right and leave the toast corner clear', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({ name: 'Desktop drawer', niche: 'finance' });
  for (const width of [768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openChannelDetail(page, channel.id, channel.name);
    const dialog = await editor(page, 'Edit channel');
    await drawerEntered(dialog);
    await raiseSaveError(page, dialog, channel.id);
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeCloseTo(width, 0);
    expect(box!.y).toBeCloseTo(0, 0);
    expect(box!.height).toBeCloseTo(900, 0);
    await expectToastsClearOfDialog(page, `desktop drawer at ${width}px`);
    await discardEditor(page, dialog, channel.id);
    const shortForm = await editor(page, 'Add output');
    await drawerEntered(shortForm);
    const shortBox = await shortForm.boundingBox();
    expect(shortBox).not.toBeNull();
    expect(shortBox!.x + shortBox!.width).toBeCloseTo(width, 0);
    expect(shortBox!.height).toBeCloseTo(900, 0);
    if (width === 1440) expect(shortBox!.width).toBeLessThan(box!.width);
    await page.keyboard.press('Escape');
    await expect(shortForm).toBeHidden();
  }
});

for (const kind of ['channel', 'series'] as const) {
  test(`[REQ-channel-041.S4] ${kind} saving blocks dismissal and a refusal preserves the draft`, async ({
    page,
    request,
    channelsApi,
  }) => {
    const channel = await channelsApi.create({ name: `Pending ${kind} drawer`, niche: 'finance' });
    let endpoint: string;
    let dialog: Locator;
    let draft: Locator;
    let closeName: string;
    if (kind === 'channel') {
      await openChannelDetail(page, channel.id, channel.name);
      dialog = await openEditChannelModal(page);
      draft = byId(dialog, UI.channelDetailDescriptionInput);
      endpoint = `**/channels/${channel.id}`;
      closeName = 'Close edit channel';
    } else {
      const series = await createSeries(request, channel.id, { title: 'Pending series drawer' });
      await openSeriesDetail(page, channel.id, series.id, 'Pending series drawer');
      await byId(page, UI.editSeriesButton).click();
      dialog = editSeriesModal(page);
      draft = byId(dialog, UI.seriesTitleInput);
      endpoint = `**/series/${series.id}`;
      closeName = 'Close edit series';
    }
    await draft.fill('Owner draft to preserve');
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let received!: () => void;
    const arrived = new Promise<void>((resolve) => {
      received = resolve;
    });
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      received();
      await held;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: 'Drawer save refused' }),
      });
    });
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await arrived;
    try {
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      await expect(byId(dialog, UI.discardChangesButton)).toHaveCount(0);
      await dialog
        .getByRole('button', { name: closeName })
        .evaluate((button: HTMLButtonElement) => button.click());
      await expect(dialog).toBeVisible();
      await page.mouse.click(2, 400);
      await expect(dialog).toBeVisible();
      await expect(draft).toHaveValue('Owner draft to preserve');
    } finally {
      release();
    }
    await expect(dialog).toBeVisible();
    await expect(draft).toHaveValue('Owner draft to preserve');
    await expect(page.getByText(/Drawer save refused/)).toBeVisible();
  });
}

for (const kind of ['channel', 'series'] as const) {
  for (const outcome of ['conflict', 'partial', 'refresh'] as const) {
    test(`[REQ-channel-041.S4] ${kind} ${outcome} keeps the correct save outcome`, async ({
      page,
      request,
      channelsApi,
    }) => {
      const channel = await channelsApi.create({
        name: `Drawer ${kind} ${outcome}`,
        niche: 'finance',
      });
      await channelsApi.setFieldDefinitions(channel.id, kind, [
        channelsApi.textField('Drawer field'),
      ]);
      let dialog: Locator;
      let title: Locator;
      let opener: Locator;
      let refreshAttempted = false;
      let entityId = channel.id;
      if (kind === 'channel') {
        await openChannelDetail(page, channel.id, channel.name);
        opener = byId(page, UI.editChannelButton);
        dialog = await openEditChannelModal(page);
        title = byId(dialog, UI.channelDetailDescriptionInput);
      } else {
        const series = await createSeries(request, channel.id, { title: 'Partial series' });
        entityId = series.id;
        await openSeriesDetail(page, channel.id, series.id, 'Partial series');
        opener = byId(page, UI.editSeriesButton);
        await opener.click();
        dialog = editSeriesModal(page);
        title = byId(dialog, UI.seriesTitleInput);
      }
      const field = byId(dialog, UI.attributeValueInput('Drawer field'));
      // The channel re-reads only after a values-only save (a basics or definitions write answers
      // with the whole channel), so that is the save whose refresh can fail.
      const valuesOnly = kind === 'channel' && outcome === 'refresh';
      if (!valuesOnly) await title.fill('Changed basics');
      if (valuesOnly) await field.fill('Saved field value');
      else if (outcome !== 'refresh') await field.fill('Unwritten field draft');
      const fieldsPath = `**/channels/${channel.id}/field-values/${kind}/${entityId}`;
      const basicsPath = kind === 'channel' ? `**/channels/${channel.id}` : `**/series/${entityId}`;
      if (outcome !== 'refresh') {
        await page.route(fieldsPath, async (route) => {
          if (route.request().method() !== 'PUT') return route.fallback();
          await route.fulfill({
            status: outcome === 'conflict' ? 409 : 503,
            contentType: 'application/json',
            body: JSON.stringify({
              code: outcome === 'conflict' ? 'CONFLICT' : 'SERVICE_UNAVAILABLE',
              message: `${outcome} field save`,
            }),
          });
        });
      } else {
        let written = false;
        if (valuesOnly) {
          await page.route(fieldsPath, async (route) => {
            if (route.request().method() === 'PUT') written = true;
            return route.fallback();
          });
        }
        await page.route(basicsPath, async (route) => {
          if (route.request().method() === 'PATCH') {
            written = true;
            return route.continue();
          }
          if (written && route.request().method() === 'GET') {
            refreshAttempted = true;
            return route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: 'refresh refused' }),
            });
          }
          return route.fallback();
        });
      }
      await dialog.getByRole('button', { name: 'Save changes' }).click();
      if (outcome === 'refresh') {
        await expect(dialog).toBeHidden();
        await expect(opener).toBeFocused();
        await expect.poll(() => refreshAttempted).toBe(true);
        if (kind === 'channel') {
          await expect(
            page.getByTestId(TID.toastItem).filter({ hasText: /Saved, but refresh failed/i }),
          ).toBeVisible();
          await page.unroute(basicsPath);
          const stored = await channelsApi.get(channel.id);
          expect(Object.values(stored.channelFieldValues)).toContain('Saved field value');
        } else {
          await expect(toast(page, 'Series saved')).toBeVisible();
          await expect(page.getByText(/refresh failed/i)).toBeVisible();
        }
      } else {
        await expect(dialog).toBeVisible();
        await expect(field).toHaveValue('Unwritten field draft');
        const reason =
          outcome === 'conflict' && kind === 'channel'
            ? /Fields changed in another tab/
            : new RegExp(`${outcome} field save`);
        await expect(page.getByText(reason)).toBeVisible();
        const stored =
          kind === 'channel'
            ? await channelsApi.get(channel.id)
            : await (await request.get(`${apiUrl()}/series/${entityId}`)).json();
        expect(kind === 'channel' ? stored.description : stored.title).toBe('Changed basics');
      }
    });
  }
}

for (const kind of ['channel', 'series'] as const) {
  test(`[REQ-channel-041.S4] ${kind} clean overlay dismissal and dirty close confirmation`, async ({
    page,
    request,
    channelsApi,
  }) => {
    const channel = await channelsApi.create({ name: `Dismiss ${kind} drawer`, niche: 'finance' });
    let opener: Locator;
    let dialog: Locator;
    let draft: Locator;
    if (kind === 'channel') {
      await openChannelDetail(page, channel.id, channel.name);
      opener = byId(page, UI.editChannelButton);
      dialog = byId(page, UI.editChannelModal);
      draft = byId(dialog, UI.channelDetailDescriptionInput);
    } else {
      const series = await createSeries(request, channel.id, { title: 'Dismiss series' });
      await openSeriesDetail(page, channel.id, series.id, 'Dismiss series');
      opener = byId(page, UI.editSeriesButton);
      dialog = editSeriesModal(page);
      draft = byId(dialog, UI.seriesTitleInput);
    }
    await opener.click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(2, 400);
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await draft.fill('Unsaved owner draft');
    await page.keyboard.press('Escape');
    await expect(byId(dialog, UI.discardChangesButton)).toBeVisible();
    await byId(dialog, UI.keepEditingButton).click();
    await expect(draft).toHaveValue('Unsaved owner draft');
    await page.mouse.click(2, 400);
    await expect(byId(dialog, UI.discardChangesButton)).toBeVisible();
    await byId(dialog, UI.discardChangesButton).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
}

test('[REQ-channel-041.S4] Cancel pressed while the drawer is leaving keeps focus on the opener', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({ name: 'Leaving drawer', niche: 'finance' });
  await openChannelDetail(page, channel.id, channel.name);
  const opener = byId(page, UI.editChannelButton);
  const dialog = await openEditChannelModal(page);
  const cancel = await byId(dialog, UI.cancelModalButton).boundingBox();
  expect(cancel).not.toBeNull();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  // A real press where Cancel is, while the panel is still sliding out.
  expect(await dialog.count(), 'the drawer is still leaving').toBe(1);
  await page.mouse.click(cancel!.x + cancel!.width / 2, cancel!.y + cancel!.height / 2);
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('[REQ-channel-041.S1] phone sheet enters from the bottom edge', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({ name: 'Phone motion', niche: 'finance' });
  await page.setViewportSize({ width: 375, height: 667 });
  await openChannelDetail(page, channel.id, channel.name);
  const opener = byId(page, UI.editChannelButton);
  await opener.evaluate((button) => {
    button.addEventListener(
      'click',
      () => {
        const positions: number[] = [];
        (window as Window & { sheetPositions?: number[] }).sheetPositions = positions;
        (window as Window & { sheetDone?: boolean }).sheetDone = false;
        const frame = () => {
          const dialog = document.querySelector('[role="dialog"][aria-labelledby]');
          if (dialog) {
            positions.push(dialog.getBoundingClientRect().top);
            if (getComputedStyle(dialog).transform === 'none') {
              (window as Window & { sheetDone?: boolean }).sheetDone = true;
              return;
            }
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      },
      { once: true },
    );
  });
  await opener.click();
  const dialog = byId(page, UI.editChannelModal);
  await drawerEntered(dialog);
  await page.waitForFunction(() => (window as Window & { sheetDone?: boolean }).sheetDone === true);
  const positions = await page.evaluate(
    () => (window as Window & { sheetPositions?: number[] }).sheetPositions ?? [],
  );
  expect(positions.length, 'sheet must move over multiple frames').toBeGreaterThan(2);
  expect(positions[0]!, 'sheet starts near the bottom edge').toBeGreaterThan(567);
  expect(positions[0]!).toBeGreaterThan(positions.at(-1)! + 10);
  const box = await dialog.boundingBox();
  expect(box!.y + box!.height).toBeCloseTo(667, 0);
});

test('[UIC-B7] [REQ-channel-041.S3] all 13 editor drawers give every control a 44px target at 375px', async ({
  page,
  request,
  channelsApi,
}) => {
  test.setTimeout(150_000);
  const nominal = await seedNominalProfile(channelsApi);
  const video = await seedVideoProfile(request, 'nominal', { namePrefix: 'drawer44' });
  const playbook = await seedPlaybookNominalProfile(request);
  const channel = await createFinanceChannel(request, 'Touch series');
  const series = await createSeries(request, channel.id, { title: 'Touch drawer series' });
  await page.setViewportSize({ width: 375, height: 667 });

  const findings: string[] = [];
  const checked: string[] = [];
  /** Opens one drawer with its own control, measures every target in it, and closes it. */
  async function check(opener: Locator, name: string): Promise<void> {
    await opener.click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    await drawerEntered(dialog);
    await expectTouchTargets44(page, name).catch((error: Error) => {
      findings.push(error.message.split('\n\n')[0]!);
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    checked.push(name);
  }
  const button = (id: { name: string }) =>
    page.getByRole('button', { name: id.name, exact: true }).first();

  await page.goto('/channels');
  await check(button(UI.newChannelButton), UI.newChannelModal.name);

  await openChannelDetail(page, nominal.channel.id, nominal.channel.name);
  await check(button(UI.addOutputButton), UI.addOutputModal.name);
  await check(button(UI.editOutputBriefButton('Script')), UI.editOutputModal('Script').name);
  await check(button(UI.editChannelButton), UI.editChannelModal.name);
  await check(button(UI.editSeriesEpisodeFieldsButton), UI.editSeriesEpisodeFieldsModal.name);

  await page.goto(`/channels/${channel.id}/series`);
  await check(button(UI.newSeriesButton), UI.newSeriesModal.name);

  await openSeriesDetail(page, channel.id, series.id, 'Touch drawer series');
  await generatePlan(page, series.id);
  await expectSeriesStatus(page, 'Proposed');
  await clearToasts(page);
  await check(button(UI.editSeriesButton), UI.editSeriesModal.name);
  await check(button(UI.reworkPlanButton), UI.reworkPlanModal.name);

  await page.goto(`/episodes/${video.episodeId}`);
  await check(button(UI.editEpisodeFieldsButton), UI.editEpisodeFieldsModal.name);
  await check(button(UI.reworkStepButton('Script')), UI.reworkStepModal.name);

  await page.goto('/playbook');
  await check(button(UI.testSceneNeedButton), UI.sceneNeedModal.name);

  await page.goto(`/playbook/${playbook.numberLands.id}`);
  await check(button(UI.reviseMoveButton), UI.reviseMoveModal.name);
  await check(button(UI.addMoveUseButton), UI.addMoveUseModal.name);

  // The seeded episodes' runs are not left waiting for the next journey.
  for (const episode of video.series.episodes) {
    await request.post(`${apiUrl()}/episodes/${episode.id}/cancel`, { data: {} });
  }
  expect(new Set(checked).size, 'every editor drawer was opened').toBe(13);
  expect(findings).toEqual([]);
});
