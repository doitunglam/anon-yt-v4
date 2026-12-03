import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID, UI } from '../../../src/shared/ui/lib/test-ids.js';
import { expectLayersInViewport } from './layers.js';

/**
 * Entity-profile quality oracles (`docs/testing-guide.md` §11): the entity profile header, its
 * identity column, and the step fold toggle above the gate band.
 */

export interface EntityProfileHeaderOptions {
  channelName: string;
  expectedDescription?: string;
  expectedFieldLabels?: readonly string[];
  unsetFieldLabel?: string;
  checkOverflowDeleteMenu?: boolean;
}

/**
 * 16. Entity profile header (`[UIC-H5]`, `REQ-channel-033.S1..S3`, `RULE-entity-profile`):
 * Verifies avatar initials tile, single `<h1>`, single dot-form `EntityStatusBadge`, `CategoryText`
 * meta line (never a niche `Badge`), read-only description, every entity-level custom field shown
 * directly in the profile header (`Not set · Add value` focuses that row's `Value` input inside
 * `Edit channel`, `(i)` opens `TID.infoTipPopover`), zero legacy `Description`/`Custom fields`
 * cards, and `Delete channel…` moved inside the header `⋯` menu with in-place confirmation.
 */
export async function expectEntityProfileHeader(
  page: Page,
  label: string,
  options: EntityProfileHeaderOptions,
): Promise<void> {
  const {
    channelName,
    expectedDescription,
    expectedFieldLabels = [],
    unsetFieldLabel,
    checkOverflowDeleteMenu = false,
  } = options;

  const heading = page.getByRole(UI.channelDetailHeading(channelName).role, {
    level: 1,
    name: UI.channelDetailHeading(channelName).name,
  });
  await expect(heading, `[oracle:expectEntityProfileHeader] ${label}: h1 missing`).toBeVisible();

  await expect(
    page.getByTestId(TID.entityStatusBadge),
    `[oracle:expectEntityProfileHeader] ${label}: expected exactly one EntityStatusBadge`,
  ).toHaveCount(1);

  const headerMeta = page.getByTestId(TID.channelHeaderMeta);
  await expect(headerMeta).toBeVisible();
  expect(
    await headerMeta.getByTestId(TID.categoryText).count(),
    `[oracle:expectEntityProfileHeader] ${label}: channelHeaderMeta must use CategoryText items`,
  ).toBeGreaterThanOrEqual(1);

  // Zero legacy cards on detail page.
  await expect(
    page.getByRole('heading', { name: 'Description & channel values' }),
    `[oracle:expectEntityProfileHeader] ${label}: legacy Description card must be absent`,
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Custom fields' }),
    `[oracle:expectEntityProfileHeader] ${label}: legacy Custom fields card must be absent`,
  ).toHaveCount(0);

  if (expectedDescription) {
    await expect(page.getByText(expectedDescription).first()).toBeVisible();
  }

  // Every expected channel field is directly visible in the profile header (never collapsed).
  const profileItems = page.getByTestId(TID.profileFieldItem);
  if (expectedFieldLabels.length > 0) {
    await expect(profileItems).toHaveCount(expectedFieldLabels.length);
    for (const fieldLabel of expectedFieldLabels) {
      await expect(profileItems.filter({ hasText: fieldLabel }).first()).toBeVisible();
    }
    const firstInfo = UI.profileFieldInfoButton(expectedFieldLabels[0]!);
    const infoBtn = page.getByRole(firstInfo.role, { name: firstInfo.name });
    await expect(infoBtn).toBeVisible();
    await infoBtn.click();
    const popover = page.getByTestId(TID.infoTipPopover);
    await expect(popover).toBeVisible();
    await expectLayersInViewport(page, `${label} :: profile field InfoTip`);
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
  }

  // Header actions at rest: single Edit channel + overflow ⋯ menu, no visible Delete channel button.
  await expect(
    page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
  ).toBeVisible();
  const moreBtn = page.getByRole(UI.moreChannelActionsButton.role, {
    name: UI.moreChannelActionsButton.name,
  });
  await expect(moreBtn).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete channel' })).toHaveCount(0);

  if (unsetFieldLabel) {
    const addValueId = UI.addFieldValueButton(unsetFieldLabel);
    const addValueBtn = page.getByRole(addValueId.role, { name: addValueId.name });
    await expect(addValueBtn).toBeVisible();
    await addValueBtn.click();
    const modal = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
    await expect(modal).toBeVisible();
    const valueInputId = UI.attributeValueInput(unsetFieldLabel);
    await expect(
      modal.getByRole(valueInputId.role, { name: valueInputId.name }),
      `[oracle:expectEntityProfileHeader] ${label}: Add value did not focus "${unsetFieldLabel}" Value input`,
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  }

  if (checkOverflowDeleteMenu) {
    await moreBtn.click();
    const deleteItem = page.getByRole(UI.deleteChannelMenuItem.role, {
      name: UI.deleteChannelMenuItem.name,
    });
    await expect(deleteItem).toBeVisible();
    await deleteItem.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    const cancelBtn = page.getByRole(UI.cancelDeleteButton.role, {
      name: UI.cancelDeleteButton.name,
    });
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    await expect(moreBtn).toBeVisible();
  }
}

export interface ProfileIdentityFitsOptions {
  channelName: string;
  /** Minimum share of the header width the identity column takes (default `0.5`). */
  minShare?: number;
  /** Maximum number of lines the `<h1>` may wrap to (default `1`, for a two-word name). */
  maxHeadingLines?: number;
}

/**
 * 18. Profile header identity column (`REQ-channel-033.S4`): the identity column (the box holding
 * the `<h1>` and `TID.channelHeaderMeta`) takes at least `minShare` of the header (the box that also
 * holds `Edit channel`), and the `<h1>` wraps to at most `maxHeadingLines` lines. Round 3 review:
 * at 768 the actions sat beside a 154px identity column, breaking "Ledger / Lane".
 */
export async function expectProfileIdentityFits(
  page: Page,
  label: string,
  options: ProfileIdentityFitsOptions,
): Promise<void> {
  const { channelName, minShare = 0.5, maxHeadingLines = 1 } = options;
  const headingId = UI.channelDetailHeading(channelName);
  const heading = page.getByRole(headingId.role, { level: 1, name: headingId.name });
  await expect(heading, `[oracle:expectProfileIdentityFits] ${label}: h1 missing`).toBeVisible();
  const editButton = page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });
  await expect(editButton).toBeVisible();
  const editHandle = await editButton.elementHandle();

  const result = await heading.evaluate(
    (h1, { edit, metaId }) => {
      const meta = document.querySelector(`[data-testid="${metaId}"]`);
      let identity: HTMLElement | null = h1.parentElement;
      while (identity && !(meta && identity.contains(meta))) identity = identity.parentElement;
      let header: HTMLElement | null = identity;
      while (header && !(edit && header.contains(edit))) header = header.parentElement;

      const range = document.createRange();
      range.selectNodeContents(h1);
      const tops: number[] = [];
      for (const r of range.getClientRects()) {
        if (r.width <= 0 || r.height <= 0) continue;
        if (!tops.some((t) => Math.abs(t - r.top) <= 2)) tops.push(r.top);
      }
      return {
        identityWidth: identity ? identity.getBoundingClientRect().width : null,
        headerWidth: header ? header.getBoundingClientRect().width : null,
        headingLines: tops.length,
      };
    },
    { edit: editHandle, metaId: TID.channelHeaderMeta },
  );

  expect(
    result.identityWidth,
    `[oracle:expectProfileIdentityFits] ${label}: identity column (h1 + meta) not found`,
  ).not.toBeNull();
  expect(
    result.headerWidth,
    `[oracle:expectProfileIdentityFits] ${label}: header box holding Edit channel not found`,
  ).not.toBeNull();
  expect(
    result.identityWidth!,
    `[oracle:expectProfileIdentityFits] ${label}: identity column is ${result.identityWidth}px of a ${result.headerWidth}px header (< ${minShare * 100}%)`,
  ).toBeGreaterThanOrEqual(result.headerWidth! * minShare);
  expect(
    result.headingLines,
    `[oracle:expectProfileIdentityFits] ${label}: h1 "${channelName}" wraps to ${result.headingLines} lines (max ${maxHeadingLines})`,
  ).toBeLessThanOrEqual(maxHeadingLines);
}

export interface StepFoldOptions {
  /** Step id (`script`, `assembly`, …) for `TID.stepTimelineItem`. */
  step: string;
  /** The visible fold toggle of that step (`UI.showMoreStepOutputsButton` / `showLessStepOutputsButton`). */
  toggle: Locator;
  /** Maximum lines the gate band text may wrap to (e.g. `2` at 375). */
  maxBandLines?: number;
}

/**
 * 19. Step fold vs gate band (`REQ-channel-030.S7`): the fold toggle sits on its own line above the
 * step's `TID.gateBand` (toggle bottom <= band top), the band is as wide as the step's output rows
 * (`±2px`), and optionally the band text wraps to at most `maxBandLines`. Round 3 review: the toggle
 * shared a row with the band and squeezed it to 4 lines at 375.
 */
export async function expectStepFoldAboveGateBand(
  page: Page,
  label: string,
  options: StepFoldOptions,
): Promise<void> {
  const { step, toggle, maxBandLines } = options;
  const stepItem = page.getByTestId(TID.stepTimelineItem(step));
  const band = stepItem.getByTestId(TID.gateBand);
  const firstRow = stepItem.getByTestId(TID.outputItem).first();
  await expect(
    toggle,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} toggle`,
  ).toBeVisible();
  await expect(
    band,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} gate band`,
  ).toBeVisible();
  await expect(firstRow).toBeVisible();

  const toggleBox = (await toggle.boundingBox())!;
  const bandBox = (await band.boundingBox())!;
  const rowBox = (await firstRow.boundingBox())!;

  expect(
    toggleBox.y + toggleBox.height,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} fold toggle (bottom ${(toggleBox.y + toggleBox.height).toFixed(1)}px) is not above the gate band (top ${bandBox.y.toFixed(1)}px)`,
  ).toBeLessThanOrEqual(bandBox.y + 1);
  expect(
    bandBox.width,
    `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} gate band is ${bandBox.width.toFixed(1)}px wide, rows are ${rowBox.width.toFixed(1)}px (band must be full width)`,
  ).toBeGreaterThanOrEqual(rowBox.width - 2);

  if (maxBandLines !== undefined) {
    const lines = await band.evaluate((el) => {
      const tops: number[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n = walker.nextNode();
      while (n) {
        if ((n.textContent ?? '').trim().length > 0) {
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            if (r.width <= 0 || r.height <= 0) continue;
            if (!tops.some((t) => Math.abs(t - r.top) <= 2)) tops.push(r.top);
          }
        }
        n = walker.nextNode();
      }
      return tops.length;
    });
    expect(
      lines,
      `[oracle:expectStepFoldAboveGateBand] ${label}: ${step} gate band wraps to ${lines} lines (max ${maxBandLines})`,
    ).toBeLessThanOrEqual(maxBandLines);
  }
}
