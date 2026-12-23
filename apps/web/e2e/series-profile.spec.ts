import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { expectLayersInViewport } from './support/oracles.js';
import { createFinanceChannel, createSeries } from './support/series.js';
import { openSeriesDetail, saveSeriesFields, saveSeriesValues } from './support/series-detail.js';

const title = 'Hidden balance sheets of the largest listed retailers and their lease notes '
  .repeat(2)
  .slice(0, 120)
  .trim();
const url = `https://example.com/${'filings'.repeat(36)}`;
const value = 'A long audience description for viewers reading annual reports. '.repeat(30);

async function seed(request: Parameters<typeof createFinanceChannel>[0]) {
  const channel = await createFinanceChannel(request, 'Profile bounds');
  const fields = await saveSeriesFields(request, channel.id, [
    { label: 'Target audience', filledBy: 'owner', instruction: 'Audience' },
    { label: 'Primary source URL', filledBy: 'owner', instruction: 'Source' },
  ]);
  const series = await createSeries(request, channel.id, { title, topic: 'Annual reports' });
  await saveSeriesValues(request, channel.id, series.id, {
    [fields[0]!.key]: value,
    [fields[1]!.key]: url,
  });
  return { channel, series };
}

test('[REQ-series-ui-002.S5] [UIC-H5] long profile values are bounded and expandable', async ({
  page,
  request,
}) => {
  const { channel, series } = await seed(request);
  for (const width of [320, 375, 1440])
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 667 });
      await page.emulateMedia({ colorScheme: scheme });
      await openSeriesDetail(page, channel.id, series.id, title);
      const field = page.getByTestId(TID.profileFieldItem).filter({ hasText: 'Target audience' });
      const expand = field.getByRole(UI.fadeClampExpand('Target audience').role, {
        name: UI.fadeClampExpand('Target audience').name,
      });
      await expect(expand, `${width} ${scheme}: profile value needs a disclosure`).toBeVisible();
      await expect(field.getByText(value), 'profile value fade').toHaveCSS(
        'mask-image',
        /gradient/,
      );
      await expand.click();
      await expect(field.getByText(value)).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    }
});

test('[REQ-series-ui-002.S6] [UIC-H5] long title and URL stay bounded with full values accessible', async ({
  page,
  request,
}) => {
  const { channel, series } = await seed(request);
  for (const width of [320, 375, 1440])
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 667 });
      await page.emulateMedia({ colorScheme: scheme });
      await openSeriesDetail(page, channel.id, series.id, title);
      const heading = page.getByRole('heading', { level: 1, name: title });
      await expect(heading).toHaveAttribute('title', title);
      const fits = await heading.evaluate(
        (el) =>
          el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) * 2 + 1,
      );
      expect(fits, `${width} ${scheme}: title must fit two lines`).toBe(true);
      const link = page.getByRole('link', { name: url });
      await expect(link).toHaveAttribute('href', url);
      await expect(link).toHaveCSS('text-overflow', 'ellipsis');
      await link.hover();
      await expect(page.getByRole('tooltip')).toHaveText(url);
      await page.mouse.move(0, 0);
      await link.focus();
      await expect(page.getByRole('tooltip')).toHaveText(url);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    }
});

test('[REQ-series-ui-009.S4] [UIC-B4] disabled navigation tooltip stays in viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/channels');
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  const link = page.getByRole('link', { name: 'Series', exact: true });
  await expect(link).toHaveAttribute('aria-disabled', 'true');
  await page.bringToFront();
  await page.getByRole('link', { name: 'Channels', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveText('Select a channel first');
  await expectLayersInViewport(page, 'disabled Series navigation');
});
