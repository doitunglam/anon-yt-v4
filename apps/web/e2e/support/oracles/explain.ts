import { expect, type Page } from '@playwright/test';
import { UI } from '../../../src/shared/ui/lib/test-ids.js';
import { planGuideDrawer } from '../app.js';
import { expectLayersInViewport } from './layers.js';
import { expectNoHoverOnlyLayers } from './owner-review.js';

/** Retained options for callers of the shared explanation oracle. */
export interface ExplainTooltipsOracleOptions {
  includeInfoTips?: boolean;
  includeColorSchemeToggle?: boolean;
}

/** Explanations require activation; the production-plan explanation lives in one Drawer. */
export async function expectExplainTooltips(
  page: Page,
  label: string,
  options: ExplainTooltipsOracleOptions = {},
): Promise<void> {
  await expectNoHoverOnlyLayers(page, label);
  if (options.includeInfoTips === false) return;
  const trigger = page.getByRole(UI.productionPlanInfoButton.role, {
    name: UI.productionPlanInfoButton.name,
  });
  if ((await trigger.count()) === 0) return;
  await trigger.focus();
  await page.waitForTimeout(400);
  await expect(
    page.getByRole(UI.tooltipPopup.role),
    `[oracle:expectExplainTooltips] ${label}: focus opens a tooltip`,
  ).toHaveCount(0);
  await trigger.click();
  const drawer = page.getByRole(planGuideDrawer.role, {
    name: planGuideDrawer.name,
  });
  await expect(drawer, `[oracle:expectExplainTooltips] ${label}: plan Drawer`).toBeVisible();
  // `D18`: the drawer is the visual guide — five numbered sections, timeline and demo gate.
  await expect(drawer.getByText('Pause between steps', { exact: true })).toBeVisible();
  await expect(
    drawer.getByRole('switch', { name: 'Demo: pause after Script for review' }),
  ).toBeVisible();
  await expectLayersInViewport(page, label);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
}
