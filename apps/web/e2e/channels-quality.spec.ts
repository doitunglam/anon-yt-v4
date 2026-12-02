import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  channelCard,
  clearToasts,
  descriptionCard,
  newestToast,
  openChannelDetail,
  openEditChannelModal,
  outputItem,
  toastMessage,
} from './support/app.js';
import {
  PAIRWISE_CONTEXTS,
  formatContext,
  openContextPage,
  type ContextSpec,
} from './support/contexts.js';
import { expect, test } from './support/fixtures.js';
import {
  expectAllStateOracles,
  expectAnchorsResolve,
  expectAxeClean,
  expectFocusNotObscured,
  expectHeaderAligned,
  expectHoverLayerPersists,
  expectLayersInViewport,
  expectNoClippedText,
  expectReflow,
  expectSentenceCase,
  expectToastsClearOfDialog,
  expectTouchTargets44,
} from './support/oracles.js';
import {
  PRODUCING_ACTIVITY,
  STRESS_CHANNEL_NAME,
  STRESS_URL_DESCRIPTION,
  STRESS_URL_VALUE,
  WAITING_ACTIVITY,
  seedBoundaryProfile,
  seedNominalProfile,
  seedStressProfile,
  withActivityOverlay,
} from './support/profiles.js';

/**
 * Channel UI quality & state-table suite (`specs/changes/channel/test-list.md`).
 *
 * Drives the interactive state tables of `/channels` and `/channels/$channelId` across the
 * 12-row pairwise context matrix (viewport × scheme × input × data profile) and applies the
 * shared quality oracles in every reachable state.
 */

function findContext(id: string): ContextSpec {
  const found = PAIRWISE_CONTEXTS.find((ctx) => ctx.id === id);
  if (!found) throw new Error(`Unknown context id: ${id}`);
  return found;
}

test('[UIC-A6] [UIC-B3] [UIC-B4] [UIC-B7] [UIC-F4] [REQ-channel-026.S1] /channels and /channels/$id pass layout, text, touch, and card-height oracles across all 12 pairwise contexts', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(120_000);

  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  for (const ctx of PAIRWISE_CONTEXTS) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;

    try {
      await session.page.goto('/channels');
      await expect(
        session.page.getByRole(UI.channelsPageHeading.role, {
          level: 1,
          name: UI.channelsPageHeading.name,
        }),
      ).toBeVisible();
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectAllStateOracles(session.page, ctx, '/channels at rest');

      await openChannelDetail(session.page, target.id, target.name);
      await expectAllStateOracles(session.page, ctx, '/channels/$id at rest');

      expect(session.errors, `${formatContext(ctx)}: unexpected console/page errors`).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-B2] [UIC-B3] [UIC-B4] [UIC-E6] [REQ-channel-027.S2] ChannelCard description HoverCard fits viewport, wraps unbroken URLs, persists on hover-across, and dismisses on Escape', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [findContext('CTX-01'), findContext('CTX-02'), findContext('CTX-10')];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    const expectedSnippet =
      ctx.profile === 'stress' ? STRESS_URL_DESCRIPTION.slice(0, 40) : 'long-horizon equity cycles';

    try {
      await session.page.goto('/channels');
      const card = channelCard(session.page, target.name);
      const trigger = card.getByTestId(TID.channelCardDescription);
      const preview = session.page.getByTestId(TID.channelCardPreview);

      await expect(trigger).toBeVisible();

      if (ctx.input === 'mouse') {
        await trigger.hover();
      } else {
        await trigger.focus();
      }
      await expect(preview).toBeVisible();
      await expect(preview).toContainText(expectedSnippet);

      const label = `${formatContext(ctx)} :: ChannelCard HoverCard open`;
      await expectLayersInViewport(session.page, label);
      await expectReflow(session.page, label);
      await expectNoClippedText(session.page, label);

      await session.page.keyboard.press('Escape');
      await expect(preview).toBeHidden();
      // Move focus away before re-testing keyboard focus activation so a fresh focus event fires.
      if (ctx.input === 'keyboard') {
        await trigger.blur();
      }

      await expectHoverLayerPersists(session.page, {
        trigger,
        dropdown: preview,
        input: ctx.input,
        label: `${formatContext(ctx)} :: ChannelCard HoverCard`,
        supportsTouchPin: false,
      });

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-E6] [UIC-G1] [UIC-B7] [REQ-channel-028.S2] EntityStatusBadge Setup refusal Popover persists on mouse hover-across, pins on touch tap, and opens on keyboard focus', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-01'), // 320 light mouse stress
    findContext('CTX-02'), // 320 dark keyboard nominal
    findContext('CTX-03'), // 320 dark touch stress
    findContext('CTX-06'), // 375 light touch nominal
    findContext('CTX-10'), // 1440 light mouse stress
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const setupTarget = ctx.profile === 'stress' ? stress.setupChannel : nominal.setupChannel;

    try {
      // 1. /channels list card Setup badge
      await session.page.goto('/channels');
      const card = channelCard(session.page, setupTarget.name);
      const listBadge = card.getByTestId(TID.entityStatusBadge);
      const popover = session.page.getByTestId(TID.statusRefusalPopover);

      await expect(listBadge).toHaveText('Setup');
      await expectHoverLayerPersists(session.page, {
        trigger: listBadge,
        dropdown: popover,
        input: ctx.input,
        label: `${formatContext(ctx)} :: /channels Setup badge`,
        supportsTouchPin: true,
      });

      // 2. /channels/$id EntityHeader Setup badge
      await openChannelDetail(session.page, setupTarget.id, setupTarget.name);
      const headerBadge = session.page.getByTestId(TID.entityStatusBadge);
      await expect(headerBadge).toHaveCount(1);
      await expect(headerBadge).toHaveText('Setup');

      await expectHoverLayerPersists(session.page, {
        trigger: headerBadge,
        dropdown: popover,
        input: ctx.input,
        label: `${formatContext(ctx)} :: /channels/$id Setup badge`,
        supportsTouchPin: true,
      });

      // Blur before re-opening by keyboard focus so a fresh focus event fires.
      if (ctx.input === 'keyboard') {
        await headerBadge.blur();
        await headerBadge.focus();
      } else if (ctx.input === 'touch') {
        await headerBadge.tap();
      } else {
        await headerBadge.hover();
      }
      await expect(popover).toBeVisible();
      await expect(popover).toContainText('No outputs');
      await expectAllStateOracles(session.page, ctx, 'EntityStatusBadge refusal open');
      await session.page.keyboard.press('Escape');
      await expect(popover).toBeHidden();

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-A6] [UIC-B4] [UIC-B7] [UIC-E3] [UIC-G5] [REQ-channel-032.S2] EditChannelModal passes size, touch-target, reflow, and confirm-discard oracles across mobile and desktop', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-03'), // 320 dark touch stress
    findContext('CTX-05'), // 375 light keyboard stress
    findContext('CTX-10'), // 1440 light mouse stress
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      const modal = await openEditChannelModal(session.page);

      // Verify >= 44x44px touch targets on every modal control (incl. close icon) and unique footer Cancel.
      await expectAllStateOracles(session.page, ctx, 'EditChannelModal open-clean', {
        checkCards: false,
      });
      await expect(
        modal.getByRole(UI.cancelDeleteButton.role, { name: UI.cancelDeleteButton.name }),
      ).toHaveCount(1);

      const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
      });
      await descInput.fill(`Updated lean description in ${ctx.id}.`);
      await expectAllStateOracles(session.page, ctx, 'EditChannelModal open-dirty', {
        checkCards: false,
      });

      await session.page.keyboard.press('Escape');
      const discardBtn = modal.getByRole(UI.discardChangesButton.role, {
        name: UI.discardChangesButton.name,
      });
      const keepBtn = modal.getByRole(UI.keepEditingButton.role, {
        name: UI.keepEditingButton.name,
      });
      await expect(discardBtn).toBeVisible();
      await expect(keepBtn).toBeVisible();
      await expectAllStateOracles(session.page, ctx, 'EditChannelModal confirm-discard', {
        checkCards: false,
      });

      await keepBtn.click();
      await expect(descInput).toHaveValue(`Updated lean description in ${ctx.id}.`);

      await session.page.keyboard.press('Escape');
      await discardBtn.click();
      await expect(modal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] [UIC-A6] [REQ-channel-032.S3] Saving EditChannelModal keeps toasts clear of modal footer controls', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);
  const footerControls = [UI.cancelDeleteButton.name, UI.saveDescriptionButton.name];

  for (const ctx of [findContext('CTX-10'), findContext('CTX-05')]) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      const modal = await openEditChannelModal(session.page);

      const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
      });
      await descInput.fill(`Saved lean description in ${ctx.id}.`);
      const saveBtn = modal.getByRole(UI.saveDescriptionButton.role, {
        name: UI.saveDescriptionButton.name,
      });
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await expect(toastMessage(session.page, 'Saved')).toBeVisible();

      const saveLabel = `${formatContext(ctx)} :: EditChannelModal open-saved footer clearance`;
      await expectToastsClearOfDialog(session.page, saveLabel, {
        onlyControlNames: footerControls,
      });
      if (ctx.id === 'CTX-10') {
        await expectToastsClearOfDialog(session.page, `${saveLabel} (all controls)`);
      }
      await expectLayersInViewport(session.page, saveLabel);
      await expectReflow(session.page, saveLabel);

      await clearToasts(session.page);
      await modal
        .getByRole(UI.cancelDeleteButton.role, { name: UI.cancelDeleteButton.name })
        .click();
      await expect(modal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] [UIC-A6] Toasts stay clear of dialog controls on mobile fullScreen EditChannelModal and tall CustomFieldsModal', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);

  // 1. Mobile 320x640 fullScreen EditChannelModal: top-right toast must not cover Close edit channel.
  const mobileCtx = findContext('CTX-03');
  const mobile = await openContextPage(browser, mobileCtx);
  try {
    await openChannelDetail(mobile.page, stress.channel.id, STRESS_CHANNEL_NAME);
    const modal = await openEditChannelModal(mobile.page);
    await modal
      .getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
      })
      .fill('Mobile save description.');
    await modal
      .getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name })
      .click();
    await expect(toastMessage(mobile.page, 'Saved')).toBeVisible();
    await expectToastsClearOfDialog(
      mobile.page,
      `${formatContext(mobileCtx)} :: fullScreen EditChannelModal saved toast`,
    );
  } finally {
    await mobile.close();
  }

  // 2. Desktop 1440x900 tall CustomFieldsModal: toast must not overlap Close custom fields.
  const desktopCtx = findContext('CTX-10');
  const desktop = await openContextPage(browser, desktopCtx);
  try {
    await openChannelDetail(desktop.page, stress.channel.id, STRESS_CHANNEL_NAME);
    await desktop.page
      .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
      .click();
    const fieldsModal = desktop.page.getByRole(UI.customFieldsModal.role, {
      name: UI.customFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    await fieldsModal
      .getByRole(UI.addPresetFieldsButton.role, { name: UI.addPresetFieldsButton.name })
      .click();
    await expect(newestToast(desktop.page, 'Fields saved')).toBeVisible();
    await expectToastsClearOfDialog(
      desktop.page,
      `${formatContext(desktopCtx)} :: CustomFieldsModal Add preset fields toast`,
    );
  } finally {
    await desktop.close();
  }
});

test('[UIC-A6] [UIC-A7] [UIC-B2] [UIC-B3] [UIC-B4] [UIC-B7] [UIC-G4] [REQ-channel-027.S5] [REQ-channel-031.S3] AddOutputModal, CustomFieldsModal, and DescriptionCard Collapse boundaries pass oracles in every state', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(90_000);

  await channelsApi.removeAll();
  const boundary = await seedBoundaryProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const desktopCtx = findContext('CTX-10');
  const boundarySession = await openContextPage(browser, desktopCtx);
  try {
    await openChannelDetail(
      boundarySession.page,
      boundary.exactThreeFields.id,
      boundary.exactThreeFields.name,
    );
    await expect(
      descriptionCard(boundarySession.page).getByRole('button', { name: /^Show \d+ more$/ }),
    ).toHaveCount(0);
    await expectAllStateOracles(boundarySession.page, desktopCtx, 'boundary 3 fields at rest');

    await openChannelDetail(boundarySession.page, boundary.fourFields.id, boundary.fourFields.name);
    const showOne = descriptionCard(boundarySession.page).getByRole(
      UI.showMoreSummaryButton(1).role,
      { name: UI.showMoreSummaryButton(1).name },
    );
    await expect(showOne).toBeVisible();
    await showOne.click();
    await expect(
      descriptionCard(boundarySession.page).getByRole(UI.showLessFieldsButton.role, {
        name: UI.showLessFieldsButton.name,
      }),
    ).toBeVisible();
    await expectAllStateOracles(boundarySession.page, desktopCtx, 'boundary 4 fields expanded');

    expect(boundarySession.errors).toEqual([]);
  } finally {
    await boundarySession.close();
  }

  const modalContexts = [findContext('CTX-01'), findContext('CTX-08'), findContext('CTX-10')];

  for (const ctx of modalContexts) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);

      const desc = descriptionCard(session.page);
      const showMoreSummary = desc.getByRole(UI.showMoreSummaryButton(2).role, {
        name: UI.showMoreSummaryButton(2).name,
      });
      await expect(showMoreSummary).toBeVisible();
      await showMoreSummary.click();
      await expect(desc).toContainText(STRESS_URL_VALUE);
      await expectAllStateOracles(session.page, ctx, 'DescriptionCard expanded stress');
      await desc
        .getByRole(UI.showLessFieldsButton.role, { name: UI.showLessFieldsButton.name })
        .click();

      await session.page
        .getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name })
        .click();
      const addModal = session.page.getByRole(UI.addOutputModal.role, {
        name: UI.addOutputModal.name,
      });
      await expect(addModal).toBeVisible();
      await expect(session.page.getByRole(UI.tooltipPopup.role)).toHaveCount(0);
      await expectAllStateOracles(session.page, ctx, 'AddOutputModal open-empty', {
        checkCards: false,
      });

      const kindSelect = addModal.getByRole(UI.outputKindSelect.role, {
        name: UI.outputKindSelect.name,
      });
      const stepSelect = addModal.getByRole(UI.outputStepSelect.role, {
        name: UI.outputStepSelect.name,
      });
      await kindSelect.selectOption('script');
      await expect(stepSelect).toBeDisabled();
      await kindSelect.selectOption('document');
      await expect(stepSelect).toBeEnabled();

      await addModal
        .getByRole(UI.addOutputCloseButton.role, { name: UI.addOutputCloseButton.name })
        .click();
      await expect(addModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
        .click();
      const fieldsModal = session.page.getByRole(UI.customFieldsModal.role, {
        name: UI.customFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await expectAllStateOracles(session.page, ctx, 'CustomFieldsModal channel tab collapsed', {
        checkCards: false,
      });

      const showMoreFields = fieldsModal.getByRole(UI.showMoreFieldsButton(2).role, {
        name: UI.showMoreFieldsButton(2).name,
      });
      await expect(showMoreFields).toBeVisible();
      await showMoreFields.click();
      await expectAllStateOracles(session.page, ctx, 'CustomFieldsModal channel tab expanded', {
        checkCards: false,
      });

      await fieldsModal
        .getByRole(UI.customFieldLevelTab('Series').role, {
          name: UI.customFieldLevelTab('Series').name,
        })
        .click();
      await expectAllStateOracles(session.page, ctx, 'CustomFieldsModal series tab', {
        checkCards: false,
      });

      if (ctx.id === 'CTX-10') {
        const addPresetsBtn = fieldsModal.getByRole(UI.addPresetFieldsButton.role, {
          name: UI.addPresetFieldsButton.name,
        });
        await expect(addPresetsBtn).toBeEnabled();
        await addPresetsBtn.click();
        await expect(newestToast(session.page, 'Fields saved')).toBeVisible();
        await expect(addPresetsBtn).toBeDisabled();
        await clearToasts(session.page);
      }

      await session.page.keyboard.press('Escape');
      await expect(fieldsModal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-B4] [UIC-B7] [UIC-G2] [REQ-channel-029.S1] [REQ-channel-029.S2] ActivityZone is absent when idle and resolves #outputs-review-map anchor below sticky header when waiting or producing', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  const contexts = [findContext('CTX-03'), findContext('CTX-10')];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expect(session.page.getByTestId(TID.activityZone)).toHaveCount(0);

      const removeWaiting = await withActivityOverlay(
        session.page,
        nominal.channel.id,
        WAITING_ACTIVITY,
      );
      try {
        await session.page.reload();
        const zone = session.page.getByTestId(TID.activityZone);
        await expect(zone).toBeVisible();
        await expect(session.page.getByTestId(TID.entityStatusBadge)).toHaveText('Needs you');
        await expectAllStateOracles(session.page, ctx, 'ActivityZone waiting');
        await expectAnchorsResolve(session.page, `${formatContext(ctx)} :: ActivityZone`);

        const reviewLink = zone.getByRole('link').first();
        await expect(reviewLink).toBeVisible();
        await reviewLink.click();

        const targetTopCheck = await session.page.evaluate(() => {
          const hash = window.location.hash.slice(1);
          const target = hash ? document.getElementById(hash) : null;
          if (!target) return { found: false, top: -999, headerBottom: 0 };
          const banner = document.querySelector('[role="banner"]');
          const headerBottom = banner ? banner.getBoundingClientRect().bottom : 56;
          return {
            found: true,
            top: target.getBoundingClientRect().top,
            headerBottom,
          };
        });
        expect(targetTopCheck.found).toBe(true);
        expect(
          targetTopCheck.top,
          `${formatContext(ctx)}: anchor target top (${targetTopCheck.top}px) must not be hidden under sticky header (${targetTopCheck.headerBottom}px)`,
        ).toBeGreaterThanOrEqual(targetTopCheck.headerBottom - 4);
      } finally {
        await removeWaiting();
      }

      const removeProducing = await withActivityOverlay(
        session.page,
        nominal.channel.id,
        PRODUCING_ACTIVITY,
      );
      try {
        await session.page.reload();
        await expect(session.page.getByTestId(TID.activityZone)).toBeVisible();
        await expect(session.page.getByTestId(TID.entityStatusBadge)).toHaveText('Producing');
        await expectAllStateOracles(session.page, ctx, 'ActivityZone producing');
      } finally {
        await removeProducing();
      }

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-A7] [UIC-B4] [UIC-B5] [UIC-B7] [UIC-C3] [UIC-E1] [REQ-channel-026.S2] [REQ-channel-027.S3] [REQ-channel-027.S4] Mobile nav, delete in-place confirm, Popovers, and IconAction Tooltips pass oracles in open states', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  const mobileCtx = findContext('CTX-06');
  const mobile = await openContextPage(browser, mobileCtx);
  try {
    await mobile.page.goto('/channels');
    const burger = mobile.page.getByRole(UI.navToggleBurger.role, {
      name: UI.navToggleBurger.name,
    });
    const navbar = mobile.page.getByTestId(TID.appNavbar);
    await expect(burger).toBeVisible();
    await expect(navbar).toBeHidden();

    await burger.tap();
    await expect(navbar).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'mobile navbar expanded');
    await mobile.page.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name }).tap();
    await expect(navbar).toBeHidden();

    await openChannelDetail(mobile.page, nominal.channel.id, nominal.channel.name);

    await mobile.page
      .getByRole(UI.deleteChannelButton.role, { name: UI.deleteChannelButton.name })
      .tap();
    await expect(mobile.page.getByRole('dialog')).toHaveCount(0);
    await expect(
      mobile.page.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'EntityHeader delete confirming');
    await mobile.page
      .getByRole(UI.cancelDeleteButton.role, { name: UI.cancelDeleteButton.name })
      .tap();
    await expect(
      mobile.page.getByRole(UI.deleteChannelButton.role, { name: UI.deleteChannelButton.name }),
    ).toBeVisible();

    const levelBtn = mobile.page.getByRole(UI.customFieldLevelButton('Channel', 3).role, {
      name: UI.customFieldLevelButton('Channel', 3).name,
    });
    await levelBtn.tap();
    await expect(mobile.page.getByTestId(TID.customFieldLevelPopover)).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'CustomFieldsCard level popover open');
    await mobile.page.keyboard.press('Escape');
    await expect(mobile.page.getByTestId(TID.customFieldLevelPopover)).toBeHidden();

    const detailsId = UI.outputDetailsButton('Series plan');
    await mobile.page.getByRole(detailsId.role, { name: detailsId.name }).tap();
    await expect(mobile.page.getByTestId(TID.outputDetailsPopover)).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'OutputRow details popover open');
    await mobile.page.keyboard.press('Escape');
    await expect(mobile.page.getByTestId(TID.outputDetailsPopover)).toBeHidden();

    expect(mobile.errors).toEqual([]);
  } finally {
    await mobile.close();
  }

  const desktopCtx = findContext('CTX-11');
  const desktop = await openContextPage(browser, desktopCtx);
  try {
    await openChannelDetail(desktop.page, nominal.channel.id, nominal.channel.name);

    const schemeToggle = desktop.page.getByRole(UI.colorSchemeToggle.role, {
      name: UI.colorSchemeToggle.name,
    });
    await schemeToggle.focus();
    const tooltip = desktop.page.getByRole(UI.tooltipPopup.role);
    await expect(tooltip).toBeVisible();
    await expectLayersInViewport(
      desktop.page,
      `${formatContext(desktopCtx)} :: IconAction tooltip on focus`,
    );
    await desktop.page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();

    const detailsId = UI.outputDetailsButton('Series plan');
    const detailsBtn = desktop.page.getByRole(detailsId.role, { name: detailsId.name });
    await detailsBtn.click();
    await expect(desktop.page.getByTestId(TID.outputDetailsPopover)).toBeVisible();
    await expectAllStateOracles(desktop.page, desktopCtx, 'desktop dark output details popover');
    await desktop.page.keyboard.press('Escape');
    await expect(desktop.page.getByTestId(TID.outputDetailsPopover)).toBeHidden();
    await expect(detailsBtn).toBeFocused();

    const menuId = UI.outputActionsMenu('Thumbnail B');
    await desktop.page.getByRole(menuId.role, { name: menuId.name }).click();
    await expect(
      desktop.page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toBeVisible();
    await expectAllStateOracles(desktop.page, desktopCtx, 'desktop dark OutputRow actions menu');
    await desktop.page.keyboard.press('Escape');
    await expect(
      desktop.page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toHaveCount(0);

    expect(desktop.errors).toEqual([]);
  } finally {
    await desktop.close();
  }
});

test('[UIC-B7] OutputRow actions Menu items meet 44px touch target floor below sm', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const mobileCtx = findContext('CTX-06');
  const mobile = await openContextPage(browser, mobileCtx);

  try {
    await openChannelDetail(mobile.page, nominal.channel.id, nominal.channel.name);
    const menuId = UI.outputActionsMenu('Thumbnail B');
    await mobile.page.getByRole(menuId.role, { name: menuId.name }).tap();
    await expect(
      mobile.page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toBeVisible();
    await expectTouchTargets44(
      mobile.page,
      `${formatContext(mobileCtx)} :: OutputRow actions menu open`,
    );
  } finally {
    await mobile.close();
  }
});

test('[UIC-G3] [UIC-C4] [REQ-channel-030.S2] [REQ-channel-030.S4] OutputPlanCard fast single-frame pointer drag persists new order and CONFLICT rolls back cleanly', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const desktopCtx = findContext('CTX-10');
  const session = await openContextPage(browser, desktopCtx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    const assembly = session.page.getByTestId(TID.stepTimelineItem('assembly'));
    const assemblyNames = async () => assembly.getByTestId(TID.outputItemName).allTextContents();

    expect(await assemblyNames()).toEqual([
      'Video',
      'Package',
      'Thumbnail A',
      'Thumbnail B',
      'Shorts',
    ]);

    const handleBId = UI.dragOutputHandle('Thumbnail B');
    const handleAId = UI.dragOutputHandle('Thumbnail A');
    const handleB = assembly.getByRole(handleBId.role, { name: handleBId.name });
    const handleA = assembly.getByRole(handleAId.role, { name: handleAId.name });

    await handleB.scrollIntoViewIfNeeded();
    const boxB = await handleB.boundingBox();
    const boxA = await handleA.boundingBox();
    expect(boxB).not.toBeNull();
    expect(boxA).not.toBeNull();

    // Fast single-frame pointer drag (`steps: 1` + immediate `mouseup`): proves the mouse sensor
    // flushes queued animation-frame moves before dropping instead of cancelling the reorder.
    await session.page.mouse.move(boxB!.x + boxB!.width / 2, boxB!.y + boxB!.height / 2);
    await session.page.mouse.down();
    await session.page.mouse.move(boxA!.x + boxA!.width / 2, boxA!.y + boxA!.height / 2, {
      steps: 1,
    });
    await session.page.mouse.up();

    await expect(newestToast(session.page, 'Output plan saved')).toBeVisible();
    expect(await assemblyNames()).toEqual([
      'Video',
      'Package',
      'Thumbnail B',
      'Thumbnail A',
      'Shorts',
    ]);

    const stored = await channelsApi.get(nominal.channel.id);
    const storedAssembly = stored.outputPlan.types
      .filter((t) => t.step === 'assembly')
      .map((t) => t.name);
    expect(storedAssembly).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

    await handleA.focus();
    await session.page.keyboard.press('Space');
    await session.page.keyboard.press('ArrowUp');
    await expect(outputItem(session.page, 'Thumbnail A')).toHaveAttribute('data-dragging', 'true');
    await session.page.keyboard.press('Escape');
    expect(await assemblyNames()).toEqual([
      'Video',
      'Package',
      'Thumbnail B',
      'Thumbnail A',
      'Shorts',
    ]);

    // Real server CAS conflict: mutate output plan from API while browser still holds older basePlan.
    await clearToasts(session.page);
    const reorderedFromOtherTab = [...stored.outputPlan.types];
    const thumbAIdx = reorderedFromOtherTab.findIndex((t) => t.name === 'Thumbnail A');
    const shortsIdx = reorderedFromOtherTab.findIndex((t) => t.name === 'Shorts');
    const tmp = reorderedFromOtherTab[thumbAIdx]!;
    reorderedFromOtherTab[thumbAIdx] = reorderedFromOtherTab[shortsIdx]!;
    reorderedFromOtherTab[shortsIdx] = tmp;
    await channelsApi.updateOutputPlan(nominal.channel.id, reorderedFromOtherTab);

    const menuId = UI.outputActionsMenu('Thumbnail A');
    await assembly.getByRole(menuId.role, { name: menuId.name }).click();
    await session.page.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }).click();

    const errorToast = session.page
      .getByRole(UI.toastRegion.role)
      .getByTestId(TID.toastItem)
      .last();
    await expect(errorToast).toBeVisible();
    await expect(errorToast).toHaveAttribute('data-status', 'error');

    // After CONFLICT rollback + query invalidation, DOM matches server-confirmed order.
    await expect
      .poll(async () => assemblyNames())
      .toEqual(['Video', 'Package', 'Thumbnail B', 'Shorts', 'Thumbnail A']);
  } finally {
    await session.close();
  }
});

test('[UIC-E1] [UIC-E3] [UIC-F3] /channels passes axe-core WCAG 2.2 AA audit in light and dark schemes', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await seedNominalProfile(channelsApi);
  await seedStressProfile(channelsApi);

  for (const ctx of [findContext('CTX-01'), findContext('CTX-02'), findContext('CTX-10')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await session.page.goto('/channels');
      await expect(
        session.page.getByRole(UI.channelsPageHeading.role, {
          level: 1,
          name: UI.channelsPageHeading.name,
        }),
      ).toBeVisible();
      await expectAxeClean(session.page, `${formatContext(ctx)} :: /channels`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-E1] [UIC-E3] [UIC-F3] /channels/$id (populated and Setup empty plan) passes axe-core WCAG 2.2 AA audit', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const stress = await seedStressProfile(channelsApi);

  for (const ctx of [findContext('CTX-03'), findContext('CTX-10')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      await expectAxeClean(session.page, `${formatContext(ctx)} :: /channels/$id populated`);

      await openChannelDetail(session.page, stress.setupChannel.id, stress.setupChannel.name);
      await expectAxeClean(session.page, `${formatContext(ctx)} :: /channels/$id empty Setup`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-E2] Tab and Shift+Tab focus walks stay below the sticky header and inside the viewport on /channels, /channels/$id stress, and open modals', async ({
  browser,
  channelsApi,
}) => {
  test.setTimeout(120_000);

  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  // Pairwise contexts spanning 1440 and 320, light and dark, stress and nominal.
  const contexts = [
    findContext('CTX-01'), // 320 light stress
    findContext('CTX-02'), // 320 dark nominal
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-12'), // 1440 dark stress
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;

    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: /channels/$id`);

      // Also verify focus clearance inside open editor modals (Edit channel and Custom fields).
      const editModal = await openEditChannelModal(session.page);
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: EditChannelModal`);
      await session.page.keyboard.press('Escape');
      await expect(editModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
        .click();
      const fieldsModal = session.page.getByRole(UI.customFieldsModal.role, {
        name: UI.customFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: CustomFieldsModal`);
      await session.page.keyboard.press('Escape');
      await expect(fieldsModal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-C4] page-level toasts sit below the fixed AppShell header and never cover header controls', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [findContext('CTX-10'), findContext('CTX-05')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

      const scriptMatch = UI.toggleStepReviewButtonMatch('script');
      await session.page.getByRole(scriptMatch.role, { name: scriptMatch.name }).click();
      await expect(session.page.getByTestId(TID.toastItem).last()).toBeVisible();

      await expectToastsClearOfDialog(
        session.page,
        `${formatContext(ctx)} :: page toast vs AppShell header`,
      );
      await clearToasts(session.page);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-D6] boundary 1-output channel uses singular counts on /channels and /channels/$id', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const boundary = await seedBoundaryProfile(channelsApi);

  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);
  try {
    await session.page.goto('/channels');
    const oneCard = channelCard(session.page, boundary.oneOutput.name);
    await expect(oneCard).toBeVisible();
    await expect(oneCard.getByTestId(TID.channelCardMeta)).toHaveText(
      /^1 output\s*1 owner gate\s*1 field\s*English$/,
    );

    await openChannelDetail(session.page, boundary.oneOutput.id, boundary.oneOutput.name);
    await expect(session.page.getByTestId(TID.channelHeaderMeta)).toHaveText('English · 1 output');
    await expect(session.page.getByText('1 owner gate', { exact: true })).toBeVisible();
    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-D6] numeric counters use font-variant-numeric tabular-nums on /channels and /channels/$id', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const boundary = await seedBoundaryProfile(channelsApi);

  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);
  try {
    await session.page.goto('/channels');
    const oneCard = channelCard(session.page, boundary.oneOutput.name);
    await expect(oneCard).toBeVisible();
    const cardMeta = oneCard.getByTestId(TID.channelCardMeta);

    const listTabularIssues = await cardMeta.evaluate((el) => {
      const problems: string[] = [];
      for (const child of el.children) {
        const text = (child.textContent ?? '').trim();
        if (!/\d/.test(text)) continue;
        const fvn = window.getComputedStyle(child).fontVariantNumeric;
        if (!fvn.includes('tabular-nums')) {
          problems.push(`/channels counter "${text}" has font-variant-numeric="${fvn}"`);
        }
      }
      return problems;
    });
    expect(listTabularIssues).toEqual([]);

    await openChannelDetail(session.page, boundary.oneOutput.id, boundary.oneOutput.name);

    const detailTabularIssues = await session.page.evaluate((headerMetaId) => {
      const problems: string[] = [];
      const checkEl = (el: Element | null, label: string) => {
        if (!el) return;
        const fvn = window.getComputedStyle(el).fontVariantNumeric;
        if (!fvn.includes('tabular-nums')) {
          problems.push(
            `${label} "${(el.textContent ?? '').trim()}" has font-variant-numeric="${fvn}"`,
          );
        }
      };

      checkEl(document.querySelector(`[data-testid="${headerMetaId}"]`), 'EntityHeader metadata');

      // Walk visible counter text nodes inside detail section cards (`1 owner gate`, step counts,
      // and custom-field level counts like `Channel: 1`).
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        const el = node as HTMLElement;
        node = walker.nextNode();
        const direct = [...el.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => (n.textContent ?? '').trim())
          .join(' ')
          .trim();
        if (!direct) continue;
        if (
          /^\d+\s+owner gates?$/.test(direct) ||
          /^(?:Channel|Series|Episode):\s*\d+$/.test(direct) ||
          /^\d+$/.test(direct)
        ) {
          checkEl(el, 'detail counter');
        }
      }
      return problems;
    }, TID.channelHeaderMeta);

    expect(
      detailTabularIssues,
      `detail counters must use font-variant-numeric: tabular-nums:\n${detailTabularIssues.join('\n')}`,
    ).toEqual([]);
    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-B4] mobile AppShell header children are vertically centred within 2px at 320 and 375', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [findContext('CTX-01'), findContext('CTX-06')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
      await expectHeaderAligned(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expectHeaderAligned(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-G1] EntityHeader actions below sm are left-aligned in one wrapping row at 375', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-06'); // 375x667
  const session = await openContextPage(browser, ctx);

  try {
    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

    const title = session.page.getByRole(UI.channelDetailHeading(nominal.channel.name).role, {
      level: 1,
      name: UI.channelDetailHeading(nominal.channel.name).name,
    });
    const editBtn = session.page.getByRole(UI.editChannelButton.role, {
      name: UI.editChannelButton.name,
    });
    const deleteBtn = session.page.getByRole(UI.deleteChannelButton.role, {
      name: UI.deleteChannelButton.name,
    });

    const [titleBox, editBox, deleteBox] = await Promise.all([
      title.boundingBox(),
      editBtn.boundingBox(),
      deleteBtn.boundingBox(),
    ]);
    expect(titleBox).not.toBeNull();
    expect(editBox).not.toBeNull();
    expect(deleteBox).not.toBeNull();

    // Below sm, EntityHeader actions must be left-aligned with the header title and sit on one
    // wrapping row (not right-aligned or split onto two rows at 375px).
    expect(
      Math.abs(editBox!.x - titleBox!.x),
      `Edit channel left (${Math.round(editBox!.x)}px) should align with title left (${Math.round(titleBox!.x)}px) at 375px`,
    ).toBeLessThanOrEqual(2);

    const editCenterY = editBox!.y + editBox!.height / 2;
    const deleteCenterY = deleteBox!.y + deleteBox!.height / 2;
    expect(
      Math.abs(editCenterY - deleteCenterY),
      `Edit channel (y=${Math.round(editCenterY)}) and Delete channel (y=${Math.round(deleteCenterY)}) must sit on one row at 375px`,
    ).toBeLessThanOrEqual(2);
    expect(deleteBox!.x).toBeGreaterThanOrEqual(editBox!.x + editBox!.width);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-D5] headings, dialog titles, and UI buttons use sentence case on /channels, /channels/$id, and open modals', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const ctx = findContext('CTX-10');
  const session = await openContextPage(browser, ctx);

  try {
    await session.page.goto('/channels');
    await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: /channels`);

    await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: /channels/$id`, {
      ignoreTexts: [nominal.channel.name],
    });

    const editModal = await openEditChannelModal(session.page);
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: EditChannelModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(editModal).toHaveCount(0);

    await session.page
      .getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name })
      .click();
    const addModal = session.page.getByRole(UI.addOutputModal.role, {
      name: UI.addOutputModal.name,
    });
    await expect(addModal).toBeVisible();
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: AddOutputModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(addModal).toHaveCount(0);

    await session.page
      .getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name })
      .click();
    const fieldsModal = session.page.getByRole(UI.customFieldsModal.role, {
      name: UI.customFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: CustomFieldsModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(fieldsModal).toHaveCount(0);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});
