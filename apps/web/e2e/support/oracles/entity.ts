import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TID, UI } from '../../../src/shared/ui/lib/test-ids.js';
import { expectLayersInViewport } from './layers.js';

/**
 * Entity-profile quality oracles (`docs/testing-guide.md` §11): the entity profile header, its
 * identity column, and the step fold toggle below the step's output rows.
 */

export interface EntityProfileHeaderOptions {
  channelName: string;
  expectedDescription?: string;
  expectedFieldLabels?: readonly string[];
  unsetFieldLabel?: string;
  checkInlineDelete?: boolean;
}

/**
 * 16. Entity profile header (`[UIC-H5]`, `REQ-channel-033.S1..S3`, `RULE-entity-profile`):
 * Verifies avatar initials tile, single `<h1>`, single dot-form `EntityStatusBadge`, `CategoryText`
 * meta line (never a niche `Badge`), read-only description, every entity-level custom field shown
 * directly in the profile header (`Not set · Add value` focuses that row's `Value` input inside
 * `Edit channel`, `(i)` opens `TID.infoTipPopover`), zero legacy `Description`/`Custom fields`
 * cards, and the header's one destructive action shown as an inline trash `IconAction`
 * (`Delete channel…`, D12) that confirms in place.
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
    checkInlineDelete = false,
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

  // Header actions at rest: `Edit channel` plus the one inline trash `Delete channel…` icon
  // (D12: a single action is never hidden in a one-item `Menu`).
  await expect(
    page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
  ).toBeVisible();
  const deleteBtnId = UI.deleteEntityButton('channel');
  const deleteBtn = page.getByRole(deleteBtnId.role, { name: deleteBtnId.name });
  await expect(deleteBtn).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'More channel actions' }),
    `[oracle:expectEntityProfileHeader] ${label}: the header must not carry a one-item ⋯ menu`,
  ).toHaveCount(0);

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

  if (checkInlineDelete) {
    await deleteBtn.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    const cancelBtn = page.getByRole(UI.cancelDeleteButton.role, {
      name: UI.cancelDeleteButton.name,
    });
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    await expect(deleteBtn).toBeVisible();
  }
}

export interface ProfileIdentityFitsOptions {
  channelName: string;
  maxHeadingLines?: number;
}

/** Channel identity is readable in the shell and profile metadata remains visible. */
export async function expectProfileIdentityFits(
  page: Page,
  label: string,
  options: ProfileIdentityFitsOptions,
): Promise<void> {
  const { channelName, maxHeadingLines = 1 } = options;
  const id = UI.headerEntityName(channelName);
  const heading = page.getByRole(UI.appHeader.role).getByRole(id.role, {
    level: 1,
    name: id.name,
  });
  await expect(
    heading,
    `[oracle:expectProfileIdentityFits] ${label}: shell h1 missing`,
  ).toBeVisible();
  await expect(page.getByRole(id.role, { level: 1, name: id.name })).toHaveCount(1);
  await expect(page.getByTestId(TID.channelHeaderMeta)).toBeVisible();
  const result = await heading.evaluate((h1) => {
    const range = document.createRange();
    range.selectNodeContents(h1);
    const tops: number[] = [];
    for (const r of range.getClientRects()) {
      if (r.width > 0 && r.height > 0 && !tops.some((top) => Math.abs(top - r.top) <= 2))
        tops.push(r.top);
    }
    return { lines: tops.length, width: h1.getBoundingClientRect().width };
  });
  expect(
    result.width,
    `[oracle:expectProfileIdentityFits] ${label}: heading width`,
  ).toBeGreaterThan(0);
  expect(
    result.lines,
    `[oracle:expectProfileIdentityFits] ${label}: heading lines`,
  ).toBeLessThanOrEqual(maxHeadingLines);
}

export interface StepFoldOptions {
  /** Step id (`script`, `assembly`, …) for `TID.stepTimelineItem`. */
  step: string;
  /** The visible fold toggle of that step (`UI.showMoreButton` / `UI.showLessButton`). */
  toggle: Locator;
}

/**
 * 19. Step fold placement (`REQ-channel-030.S6`, D13): after `Show more` / `Show less` the fold
 * toggle sits below the step's last visible output row and inside the same content column as those
 * rows (`±2px`). D13 removed the gate band the toggle used to sit above, so the row above it is now
 * the last row the owner can see.
 */
export async function expectStepFoldBelowRows(
  page: Page,
  label: string,
  options: StepFoldOptions,
): Promise<void> {
  const { step, toggle } = options;
  const stepItem = page.getByTestId(TID.stepTimelineItem(step));
  const rows = stepItem.getByTestId(TID.outputItem).filter({ visible: true });
  await expect(
    toggle,
    `[oracle:expectStepFoldBelowRows] ${label}: ${step} fold toggle`,
  ).toBeVisible();
  await expect(rows.first()).toBeVisible();

  const rowCount = await rows.count();
  const lastRow = rows.nth(rowCount - 1);
  const toggleBox = (await toggle.boundingBox())!;
  const lastRowBox = (await lastRow.boundingBox())!;
  const firstRowBox = (await rows.first().boundingBox())!;

  expect(
    toggleBox.y,
    `[oracle:expectStepFoldBelowRows] ${label}: ${step} fold toggle (top ${toggleBox.y.toFixed(1)}px) overlaps the last output row (bottom ${(lastRowBox.y + lastRowBox.height).toFixed(1)}px)`,
  ).toBeGreaterThanOrEqual(lastRowBox.y + lastRowBox.height - 1);
  expect(
    Math.abs(toggleBox.x - firstRowBox.x),
    `[oracle:expectStepFoldBelowRows] ${label}: ${step} fold toggle starts at ${toggleBox.x.toFixed(1)}px, rows at ${firstRowBox.x.toFixed(1)}px (must share the content column)`,
  ).toBeLessThanOrEqual(2);
}
