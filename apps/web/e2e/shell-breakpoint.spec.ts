import { expect, test } from './support/fixtures.js';

test('[REQ-channel-030.S9] shell content settles immediately when crossing the mobile breakpoint', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/channels');
  await expect(page.getByRole('main')).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByRole('main')
        .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft)),
    )
    .toBeGreaterThan(200);
  await expect
    .poll(() =>
      page.getByRole('main').evaluate((element) => {
        let parent = element.parentElement;
        while (parent) {
          if (parent.hasAttribute('data-resizing')) return true;
          parent = parent.parentElement;
        }
        return false;
      }),
    )
    .toBe(false);
  await page.setViewportSize({ width: 320, height: 640 });
  const padding = await page
    .getByRole('main')
    .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft));
  expect(padding).toBeLessThanOrEqual(16);
});
