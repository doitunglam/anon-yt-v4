import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import {
  card,
  channelCard,
  clearToasts,
  expandStep,
  openChannelDetail,
  openEditChannelModal,
  outputItem,
  stepRow,
} from './support/app.js';
import {
  NAVBAR_EDGE_CONTEXTS,
  PAIRWISE_CONTEXTS,
  formatContext,
  openContextPage,
  type ContextSpec,
} from './support/contexts.js';
import { expect, test } from './support/fixtures.js';
import {
  expectAlignment,
  expectAllStateOracles,
  expectAnchorsResolve,
  expectAxeClean,
  expectEntityProfileHeader,
  expectExplainTooltips,
  expectFocusNotObscured,
  expectHeaderAligned,
  expectHoverLayerPersists,
  expectLayersInViewport,
  expectMinFontSize,
  expectNoClippedText,
  expectProfileIdentityFits,
  expectReflow,
  expectSentenceCase,
  expectToastsClearOfDialog,
  expectTokenForms,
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

function toastContaining(page: Page, text: string): Locator {
  return page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem).filter({ hasText: text });
}

function seriesEpisodeCard(page: Page): Locator {
  return card(page, UI.seriesEpisodeFieldsHeading.name);
}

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
        modal.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
      ).toHaveCount(1);

      const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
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
  const footerControls = [UI.cancelModalButton.name, UI.saveChannelChangesButton.name];

  for (const ctx of [findContext('CTX-10'), findContext('CTX-05')]) {
    const session = await openContextPage(browser, ctx);

    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);
      const modal = await openEditChannelModal(session.page);

      const descInput = modal.getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
      });
      await descInput.fill(`Saved lean description in ${ctx.id}.`);
      const saveBtn = modal.getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      });
      await saveBtn.scrollIntoViewIfNeeded();
      await saveBtn.click();
      await expect(toastContaining(session.page, 'Channel saved').last()).toBeVisible();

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
      await modal.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }).click();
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

  // 1. Mobile 320x640 fullScreen EditChannelModal: toast must not cover Close edit channel.
  const mobileCtx = findContext('CTX-03');
  const mobile = await openContextPage(browser, mobileCtx);
  try {
    await openChannelDetail(mobile.page, stress.channel.id, STRESS_CHANNEL_NAME);
    const modal = await openEditChannelModal(mobile.page);
    await modal
      .getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
        exact: true,
      })
      .fill('Mobile save description.');
    await modal
      .getByRole(UI.saveChannelChangesButton.role, { name: UI.saveChannelChangesButton.name })
      .click();
    await expect(toastContaining(mobile.page, 'Channel saved').last()).toBeVisible();
    await expectToastsClearOfDialog(
      mobile.page,
      `${formatContext(mobileCtx)} :: fullScreen EditChannelModal saved toast`,
    );
  } finally {
    await mobile.close();
  }

  // 2. Desktop 1440x900 tall Series and episode fields Modal: toast must not overlap dialog controls.
  const desktopCtx = findContext('CTX-10');
  const desktop = await openContextPage(browser, desktopCtx);
  try {
    await openChannelDetail(desktop.page, stress.channel.id, STRESS_CHANNEL_NAME);
    await desktop.page
      .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      })
      .click();
    const fieldsModal = desktop.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    const coreThesisChip = UI.presetSuggestionChip('Core Thesis');
    await fieldsModal
      .getByRole(coreThesisChip.role, { name: new RegExp(`^${coreThesisChip.name}$`, 'i') })
      .click();
    await fieldsModal
      .getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name })
      .click();
    await expect(
      toastContaining(
        desktop.page,
        'Series and episode fields saved. New series and episodes ask for them.',
      ).last(),
    ).toBeVisible();
    await expectToastsClearOfDialog(
      desktop.page,
      `${formatContext(desktopCtx)} :: EditFieldsModal saved toast`,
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
    // Channel-level fields render directly in profile header at both 3 and 4 (never collapsed).
    await openChannelDetail(
      boundarySession.page,
      boundary.exactThreeFields.id,
      boundary.exactThreeFields.name,
    );
    await expect(boundarySession.page.getByTestId(TID.profileFieldItem)).toHaveCount(3);
    await expectAllStateOracles(boundarySession.page, desktopCtx, 'boundary 3 fields at rest');

    await openChannelDetail(boundarySession.page, boundary.fourFields.id, boundary.fourFields.name);
    await expect(boundarySession.page.getByTestId(TID.profileFieldItem)).toHaveCount(4);
    await expectAllStateOracles(boundarySession.page, desktopCtx, 'boundary 4 fields at rest');

    expect(boundarySession.errors).toEqual([]);
  } finally {
    await boundarySession.close();
  }

  const modalContexts = [findContext('CTX-01'), findContext('CTX-08'), findContext('CTX-10')];

  for (const ctx of modalContexts) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, stress.channel.id, STRESS_CHANNEL_NAME);

      // Profile header renders all 5 channel fields including the long unbroken URL value.
      await expect(session.page.getByTestId(TID.profileFieldItem)).toHaveCount(5);
      await expect(
        session.page
          .getByTestId(TID.profileFieldItem)
          .filter({ hasText: STRESS_URL_VALUE })
          .first(),
      ).toBeVisible();

      // Series & episode card collapses > 3 active rows behind Show N more / Show less.
      const seCard = seriesEpisodeCard(session.page);
      const showMore = seCard.getByRole('button', { name: /^Show \d+ more$/ });
      await expect(showMore).toBeVisible();
      await showMore.click();
      const showLess = seCard.getByRole(UI.showLessFieldsButton.role, {
        name: UI.showLessFieldsButton.name,
      });
      await expect(showLess).toBeVisible();
      await expectAllStateOracles(session.page, ctx, 'SeriesEpisodeFieldsCard expanded stress');
      await showLess.click();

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
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await expectAllStateOracles(session.page, ctx, 'EditFieldsModal open', {
        checkCards: false,
      });

      if (ctx.id === 'CTX-10') {
        const coreThesisChip = UI.presetSuggestionChip('Core Thesis');
        const chip = fieldsModal.getByRole(coreThesisChip.role, {
          name: new RegExp(`^${coreThesisChip.name}$`, 'i'),
        });
        await expect(chip).toBeVisible();
        await chip.click();
        await expect(chip).toHaveCount(0);
        await fieldsModal
          .getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name })
          .click();
        await expect(
          toastContaining(
            session.page,
            'Series and episode fields saved. New series and episodes ask for them.',
          ).last(),
        ).toBeVisible();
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
        await expect(reviewLink).toHaveAttribute('href', '#production-plan');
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

    const moreBtn = mobile.page.getByRole(UI.moreChannelActionsButton.role, {
      name: UI.moreChannelActionsButton.name,
    });
    await moreBtn.tap();
    await mobile.page
      .getByRole(UI.deleteChannelMenuItem.role, { name: UI.deleteChannelMenuItem.name })
      .tap();
    await expect(mobile.page.getByRole('dialog')).toHaveCount(0);
    await expect(
      mobile.page.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'EntityHeader delete confirming');
    await mobile.page
      .getByRole(UI.cancelDeleteButton.role, { name: UI.cancelDeleteButton.name })
      .tap();
    await expect(moreBtn).toBeVisible();

    const planInfoBtn = mobile.page.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await planInfoBtn.tap();
    await expect(mobile.page.getByTestId(TID.infoTipPopover)).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'Production plan InfoTip open');
    await mobile.page.keyboard.press('Escape');
    await expect(mobile.page.getByTestId(TID.infoTipPopover)).toBeHidden();

    const seInfoBtn = mobile.page.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    });
    await seInfoBtn.tap();
    await expect(mobile.page.getByTestId(TID.infoTipPopover)).toBeVisible();
    await expectAllStateOracles(mobile.page, mobileCtx, 'Series/episode fields InfoTip open');
    await mobile.page.keyboard.press('Escape');
    await expect(mobile.page.getByTestId(TID.infoTipPopover)).toBeHidden();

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

    const planInfoBtn = desktop.page.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await planInfoBtn.click();
    await expect(desktop.page.getByTestId(TID.infoTipPopover)).toBeVisible();
    await expectAllStateOracles(desktop.page, desktopCtx, 'desktop dark Production plan InfoTip');
    await desktop.page.keyboard.press('Escape');
    await expect(desktop.page.getByTestId(TID.infoTipPopover)).toBeHidden();
    await expect(planInfoBtn).toBeFocused();

    // Thumbnail B is the 4th Assembly row, hidden until the step expands (REQ-channel-030 M7)
    await expandStep(desktop.page, 'Assembly', 2);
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
    await expandStep(mobile.page, 'Assembly', 2, { tap: true });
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
    await expandStep(session.page, 'Assembly', 2);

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

    await expect(
      toastContaining(session.page, 'Thumbnail B is now made third in Assembly').last(),
    ).toBeVisible();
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

      // Also verify focus clearance inside open editor modals (Edit channel and Edit fields).
      const editModal = await openEditChannelModal(session.page);
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: EditChannelModal`);
      await session.page.keyboard.press('Escape');
      await expect(editModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await expectFocusNotObscured(session.page, `${formatContext(ctx)} :: EditFieldsModal`);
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
  for (const ctx of [findContext('CTX-10'), findContext('CTX-05')]) {
    await channelsApi.removeAll();
    const nominal = await seedNominalProfile(channelsApi);
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);

      await stepRow(session.page, 'script').getByText('Keep going', { exact: true }).click();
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
    const meta = oneCard.getByTestId(TID.channelCardMeta);
    await expect(meta).toContainText('1 output');
    await expect(meta).not.toContainText('1 outputs');
    await expect(meta).toContainText('1 review pause');
    await expect(meta).not.toContainText('1 review pauses');
    await expect(meta).toContainText('1 field');
    await expect(meta).not.toContainText('1 fields');

    await openChannelDetail(session.page, boundary.oneOutput.id, boundary.oneOutput.name);
    await expect(session.page.getByTestId(TID.channelHeaderMeta)).toContainText(
      '1 output per episode',
    );
    await expect(session.page.getByText(/1 review pause\b/)).toBeVisible();
    await expect(session.page.getByText(/1 review pauses/)).toHaveCount(0);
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
        if (/^\d+\s+review pauses?$/.test(direct) || /^\d+\s+outputs?\b/.test(direct)) {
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
    const moreBtn = session.page.getByRole(UI.moreChannelActionsButton.role, {
      name: UI.moreChannelActionsButton.name,
    });

    const [titleBox, editBox, moreBox] = await Promise.all([
      title.boundingBox(),
      editBtn.boundingBox(),
      moreBtn.boundingBox(),
    ]);
    expect(titleBox).not.toBeNull();
    expect(editBox).not.toBeNull();
    expect(moreBox).not.toBeNull();

    // Below sm, Edit channel and More channel actions sit on one horizontal row.
    const editCenterY = editBox!.y + editBox!.height / 2;
    const moreCenterY = moreBox!.y + moreBox!.height / 2;
    expect(
      Math.abs(editCenterY - moreCenterY),
      `Edit channel (y=${Math.round(editCenterY)}) and More channel actions (y=${Math.round(moreCenterY)}) must sit on one row at 375px`,
    ).toBeLessThanOrEqual(2);
    expect(moreBox!.x).toBeGreaterThanOrEqual(editBox!.x + editBox!.width);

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

    await session.page
      .getByRole(UI.newChannelButton.role, { name: UI.newChannelButton.name })
      .first()
      .click();
    const newModal = session.page.getByRole(UI.newChannelModal.role, {
      name: UI.newChannelModal.name,
    });
    await expect(newModal).toBeVisible();
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: NewChannelModal`);
    await session.page.keyboard.press('Escape');
    await expect(newModal).toHaveCount(0);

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
      .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      })
      .click();
    const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    await expect(fieldsModal).toBeVisible();
    await expectSentenceCase(session.page, `${formatContext(ctx)} :: EditFieldsModal`, {
      ignoreTexts: [nominal.channel.name],
    });
    await session.page.keyboard.press('Escape');
    await expect(fieldsModal).toHaveCount(0);

    expect(session.errors).toEqual([]);
  } finally {
    await session.close();
  }
});

test('[UIC-H2] [REQ-channel-036.S2] Timeline bullets, icon-label pairs, and output row columns align within ±1px at 768 and 1440 in light and dark', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-07'), // 768 light nominal
    findContext('CTX-08'), // 768 dark stress
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-11'), // 1440 dark nominal
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await openChannelDetail(session.page, target.id, target.name);
      await expectAlignment(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H3] [REQ-channel-036.S1] status dots, CategoryText, ActorChips, gate bands, and legend use distinct token forms across light and dark', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-01'), // 320 light stress
    findContext('CTX-02'), // 320 dark nominal
    findContext('CTX-07'), // 768 light nominal
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-11'), // 1440 dark nominal
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectTokenForms(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expectTokenForms(session.page, `${formatContext(ctx)} :: /channels/$id`, {
        expectDetailTokens: true,
      });

      if (ctx.id === 'CTX-10') {
        const removeProducing = await withActivityOverlay(
          session.page,
          target.id,
          PRODUCING_ACTIVITY,
        );
        try {
          await session.page.reload();
          await expect(session.page.getByTestId(TID.entityStatusBadge)).toHaveText('Producing');
          await expectTokenForms(session.page, `${formatContext(ctx)} :: Producing pulse active`, {
            expectDetailTokens: true,
            reducedMotion: false,
          });

          await session.page.emulateMedia({ reducedMotion: 'reduce' });
          await expectTokenForms(
            session.page,
            `${formatContext(ctx)} :: Producing pulse disabled under reduced motion`,
            { expectDetailTokens: true, reducedMotion: true },
          );
          await session.page.emulateMedia({ reducedMotion: 'no-preference' });
        } finally {
          await removeProducing();
        }
      }

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H4] [REQ-channel-035.S1] consequence tooltips and InfoTip triggers open on hover and focus with distinct consequence copy', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);

  for (const ctx of [findContext('CTX-10'), findContext('CTX-11')]) {
    const session = await openContextPage(browser, ctx);
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, nominal.channel.name)).toBeVisible();
      await expectExplainTooltips(session.page, `${formatContext(ctx)} :: /channels`, {
        includeInfoTips: false,
      });

      await openChannelDetail(session.page, nominal.channel.id, nominal.channel.name);
      await expectExplainTooltips(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[UIC-H5] [REQ-channel-033.S1] [REQ-channel-033.S2] [REQ-channel-033.S3] profile header displays identity, all channel fields, Add value focus jump, InfoTip, and overflow delete menu', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    language: 'English',
    description: 'Plain-English breakdowns of public filings.',
  });
  const saved = await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    {
      key: 'target-audience',
      label: 'Target audience',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Who every episode is written for.',
      givenTo: [],
    },
    {
      key: 'disclaimer-tagline',
      label: 'Disclaimer tagline',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Read verbatim at the end of every episode.',
      givenTo: [],
    },
    {
      key: 'house-tone',
      label: 'House tone',
      kind: 'text',
      filledBy: 'owner',
      instruction: '',
      givenTo: [],
    },
    {
      label: 'Sponsor policy',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Which sponsors the channel accepts.',
      givenTo: [],
    },
  ]);
  await channelsApi.setFieldValues(
    channel.id,
    {
      'target-audience': 'Retail investors, 25-40.',
      'disclaimer-tagline': 'Not financial advice.',
      'house-tone': 'Calm and analytical.',
    },
    'channel',
  );
  expect(saved.fieldDefinitions.filter((d) => d.level === 'channel' && !d.removed)).toHaveLength(4);

  const contexts = [
    findContext('CTX-01'), // 320 light
    findContext('CTX-04'), // 375 dark
    findContext('CTX-10'), // 1440 light
    findContext('CTX-11'), // 1440 dark
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, channel.id, channel.name);
      await expectEntityProfileHeader(session.page, `${formatContext(ctx)} :: profile header`, {
        channelName: channel.name,
        expectedDescription: 'Plain-English breakdowns of public filings.',
        expectedFieldLabels: [
          'Target audience',
          'Disclaimer tagline',
          'House tone',
          'Sponsor policy',
        ],
        unsetFieldLabel: 'Sponsor policy',
        checkOverflowDeleteMenu: true,
      });
      await expectAllStateOracles(session.page, ctx, 'profile header verified');
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-026.S8] /channels and /channels/$id have no clipped text and aligned output rows at 768 and 800 beside the desktop navbar', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  for (const ctx of NAVBAR_EDGE_CONTEXTS) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expect(session.page.getByTestId(TID.appNavbar)).toBeVisible();
      await expectNoClippedText(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expect(session.page.getByTestId(TID.appNavbar)).toBeVisible();
      await expectNoClippedText(session.page, `${formatContext(ctx)} :: /channels/$id`);
      await expectAlignment(session.page, `${formatContext(ctx)} :: /channels/$id`);
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-033.S4] profile header keeps a wide identity column and one-line name at 768 and 800', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    language: 'English',
    description: 'Plain-English breakdowns of public filings.',
  });
  await channelsApi.setFieldDefinitions(channel.id, 'channel', [
    {
      key: 'target-audience',
      label: 'Target audience',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Who every episode is written for.',
      givenTo: [],
    },
    {
      key: 'disclaimer-tagline',
      label: 'Disclaimer tagline',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Spoken at the end of every episode.',
      givenTo: [],
    },
    {
      key: 'house-tone',
      label: 'House tone',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'How the narrator sounds.',
      givenTo: [],
    },
    {
      label: 'Sponsor policy',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Which sponsors the channel accepts.',
      givenTo: [],
    },
  ]);

  for (const ctx of NAVBAR_EDGE_CONTEXTS) {
    const session = await openContextPage(browser, ctx);
    try {
      await openChannelDetail(session.page, channel.id, channel.name);
      await expectProfileIdentityFits(session.page, `${formatContext(ctx)} :: profile header`, {
        channelName: channel.name,
        minShare: 0.5,
        maxHeadingLines: 1,
      });
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});

test('[REQ-channel-036.S4] nothing renders under the 12.5px type floor on /channels, /channels/$id, and open modals across light and dark', async ({
  browser,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const nominal = await seedNominalProfile(channelsApi);
  const stress = await seedStressProfile(channelsApi);

  const contexts = [
    findContext('CTX-05'), // 375 light nominal
    findContext('CTX-04'), // 375 dark stress
    findContext('CTX-10'), // 1440 light stress
    findContext('CTX-11'), // 1440 dark nominal
  ];

  for (const ctx of contexts) {
    const session = await openContextPage(browser, ctx);
    const target = ctx.profile === 'stress' ? stress.channel : nominal.channel;
    try {
      await session.page.goto('/channels');
      await expect(channelCard(session.page, target.name)).toBeVisible();
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: /channels`);

      await openChannelDetail(session.page, target.id, target.name);
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: /channels/$id`);

      const editModal = await openEditChannelModal(session.page);
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: EditChannelModal`);
      await session.page.keyboard.press('Escape');
      await expect(editModal).toHaveCount(0);

      await session.page
        .getByRole(UI.editSeriesEpisodeFieldsButton.role, {
          name: UI.editSeriesEpisodeFieldsButton.name,
        })
        .click();
      const fieldsModal = session.page.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      await expect(fieldsModal).toBeVisible();
      await expectMinFontSize(session.page, `${formatContext(ctx)} :: EditFieldsModal`);
      await session.page.keyboard.press('Escape');
      await expect(fieldsModal).toHaveCount(0);

      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  }
});
