import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';

/** Every sidebar row against the sidebar's inner box (its border is not part of the row's room). */
async function measureRows(navbar: Locator) {
  const inner = await navbar.evaluate((nav) => {
    const left = nav.getBoundingClientRect().left + nav.clientLeft;
    return { left, right: left + nav.clientWidth };
  });
  const rows = await navbar.getByRole('link').evaluateAll((links) =>
    links.map((row) => {
      const rect = row.getBoundingClientRect();
      // The row's first child is its icon section.
      const icon = row.firstElementChild!.getBoundingClientRect();
      return {
        name: row.textContent,
        left: rect.left,
        right: rect.right,
        height: rect.height,
        iconLeft: icon.left,
      };
    }),
  );
  return { ...inner, rows };
}

/** The hover colour and the selected colour are the row's own background, so its box is both. */
async function expectEdgeToEdge(navbar: Locator) {
  const { left, right, rows } = await measureRows(navbar);
  expect(rows).toHaveLength(5);
  for (const row of rows) {
    expect(row.left, `${row.name} left edge`).toBeCloseTo(left, 0);
    expect(row.right, `${row.name} right edge`).toBeCloseTo(right, 0);
    expect(row.height, `${row.name} height`).toBeGreaterThanOrEqual(44);
  }
  return rows;
}

/** The focus ring is painted inside the row, so the sidebar edge cannot cut it off. */
async function expectFocusRingInside(page: Page, row: Locator) {
  // A real key press first, so the browser treats the focus as keyboard focus.
  await page.keyboard.press('Shift');
  await row.focus();
  const ring = await row.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      style: style.outlineStyle,
      width: parseFloat(style.outlineWidth),
      offset: parseFloat(style.outlineOffset),
    };
  });
  expect(ring.style).not.toBe('none');
  expect(ring.width).toBeGreaterThan(0);
  expect(ring.offset + ring.width).toBeLessThanOrEqual(0);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`sidebar row colours run edge to edge on desktop and phone (${colorScheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/channels');
    const navbar = page.getByTestId(TID.appNavbar);
    const selected = navbar.getByRole(UI.navChannelsLink.role, { name: UI.navChannelsLink.name });
    await expect(selected).toHaveAttribute('aria-current', 'page');

    const rows = await expectEdgeToEdge(navbar);
    const brand = await page
      .getByRole(UI.navBrandLink.role, { name: UI.navBrandLink.name })
      .boundingBox();
    for (const row of rows) {
      expect(row.iconLeft, `${row.name} icon`).toBeCloseTo(16, 0);
      expect(row.iconLeft, `${row.name} icon under the logo`).toBeCloseTo(brand!.x, 0);
    }
    await expectFocusRingInside(page, selected);

    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole(UI.navToggleBurger.role, { name: UI.navToggleBurger.name }).click();
    await expect(selected).toBeVisible();
    await expectEdgeToEdge(navbar);
    await expectFocusRingInside(page, selected);
  });
}
