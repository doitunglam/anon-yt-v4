import type { Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { expectAxeClean } from './support/oracles.js';

/**
 * Web e2e layer (docs/testing-guide.md §6) for REQ-channel-026.S7: the colour scheme is Mantine's,
 * both schemes are first-class, and the owner's choice survives a reload (RULE-color-scheme).
 *
 * The journey reads what the page paints, never the CSS: `<html data-mantine-color-scheme>` plus the
 * body's computed background, compared with Mantine's own `--mantine-color-body` of the active
 * scheme. A legacy stylesheet that pins `color-scheme` or a hex surface makes the two disagree, which
 * is exactly the broken state these tests catch.
 */

/** The relative luminance of an `rgb()`/`rgba()` colour, 0 (black) to 1 (white). */
function luminance(color: string): number {
  const parts = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [r = 0, g = 0, b = 0] = parts;
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** What the page currently paints: the scheme attribute, the body background and its luminance. */
async function paintedScheme(page: Page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const probe = document.createElement('div');
    probe.style.backgroundColor = 'var(--mantine-color-body)';
    document.body.append(probe);
    const token = getComputedStyle(probe).backgroundColor;
    probe.remove();

    return {
      scheme: document.documentElement.getAttribute('data-mantine-color-scheme'),
      body: body.backgroundColor,
      expectedBody: token,
      stored: window.localStorage.getItem('mantine-color-scheme-value'),
    };
  });
}

test('[REQ-channel-026.S7] a dark OS paints /channels dark until the owner switches to light', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  const overviewCard = page.getByRole(UI.channelCardSelectButton('Anon Analyst').role, {
    name: UI.channelCardSelectButton('Anon Analyst').name,
  });

  // No saved choice and an OS that prefers dark: the pre-paint script must land on dark before React
  // paints, so the page never flashes light.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/channels');
  await expect(overviewCard).toBeVisible();

  const dark = await paintedScheme(page);
  expect(dark.stored).toBeNull();
  expect(dark.scheme).toBe('dark');
  expect(dark.body).toBe(dark.expectedBody);
  expect(luminance(dark.body)).toBeLessThan(0.2);

  // The toggle switches at once, and Mantine stores the choice.
  await page.getByRole('button', { name: UI.colorSchemeToggle.name }).click();
  await expect.poll(async () => (await paintedScheme(page)).scheme).toBe('light');

  const light = await paintedScheme(page);
  expect(light.body).toBe(light.expectedBody);
  expect(light.body).not.toBe(dark.body);
  expect(luminance(light.body)).toBeGreaterThan(0.8);
  expect(light.stored).toBe('light');

  // The stored light choice outranks the OS preference on the next load, so a dark OS no longer wins.
  await page.reload();
  await expect(overviewCard).toBeVisible();
  const reloaded = await paintedScheme(page);
  expect(reloaded.scheme).toBe('light');
  expect(reloaded.body).toBe(light.body);
});

test('[REQ-channel-026.S7] the page holds no light surface when it renders dark', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  const detailHeading = UI.channelDetailHeading(channel.name);
  await page.emulateMedia({ colorScheme: 'dark' });

  const overviewCard = page.getByRole(UI.channelCardSelectButton(channel.name).role, {
    name: UI.channelCardSelectButton(channel.name).name,
  });
  const routes = [
    { path: '/channels', ready: overviewCard },
    {
      path: `/channels/${channel.id}`,
      ready: page.getByRole('heading', { level: 1, name: detailHeading.name }),
    },
  ];

  for (const route of routes) {
    await page.goto(route.path);
    await expect(route.ready).toBeVisible();

    const painted = await paintedScheme(page);
    expect(painted.scheme).toBe('dark');

    // A dark page must not paint a light *surface*: the legacy stylesheet used to give cards,
    // buttons and the header `#ffffff` whatever the scheme, which is the light-on-light defect. The
    // check looks at boxes big enough to be a surface, so an icon's white stroke (the burger's lines
    // are 2px tall) never counts as one.
    const surfaces = await page.evaluate(() => {
      const probe = document.createElement('div');
      const read = (value: string): string => {
        probe.style.backgroundColor = value;
        document.body.append(probe);
        const paintedBackground = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return paintedBackground;
      };
      const lightTokens = ['white', 'gray-0', 'gray-1', 'gray-2', 'gray-3'].map((name) =>
        read(`var(--mantine-color-${name})`),
      );

      return [
        ...new Set(
          [...document.querySelectorAll('body *')]
            .filter((element) => {
              const rect = element.getBoundingClientRect();
              return rect.width * rect.height >= 2000;
            })
            .map((element) => getComputedStyle(element).backgroundColor)
            .filter((background) => background !== 'rgba(0, 0, 0, 0)'),
        ),
      ].filter((background) => lightTokens.includes(background));
    });

    expect(surfaces, `${route.path} paints a light surface while the scheme is dark`).toEqual([]);
  }
});

test('[REQ-channel-036.S3] Studio desk fonts, distinct ground vs card surface, and AA contrast hold in light and dark', async ({
  page,
  channelsApi,
}) => {
  await channelsApi.removeAll();
  const channel = await channelsApi.create({
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
  });

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });

    for (const route of [
      {
        path: '/channels',
        cardTestId: TID.channelCard,
        headingName: UI.channelsPageHeading.name,
      },
      {
        path: `/channels/${channel.id}`,
        cardTestId: TID.sectionCard,
        headingName: channel.name,
      },
    ]) {
      await page.goto(route.path);
      const heading = page.getByRole('heading', { level: 1, name: route.headingName });
      await expect(heading).toBeVisible();
      await expect(page.getByTestId(route.cardTestId).first()).toBeVisible();

      const typographyAndSurfaces = await page.evaluate((cardId) => {
        const h1 =
          document.querySelector('[role="heading"][aria-level="1"]') ??
          (() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
            let n = walker.nextNode();
            while (n) {
              if ((n as HTMLElement).tagName === 'H1') return n as HTMLElement;
              n = walker.nextNode();
            }
            return null;
          })();
        const main = (() => {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
          let n = walker.nextNode();
          while (n) {
            if ((n as HTMLElement).tagName === 'MAIN') return n as HTMLElement;
            n = walker.nextNode();
          }
          return document.body;
        })();
        const card = document.querySelector(`[data-testid="${cardId}"]`) as HTMLElement | null;
        const mainBg = getComputedStyle(main).backgroundColor;
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        const groundBg =
          mainBg && mainBg !== 'rgba(0, 0, 0, 0)' && mainBg !== 'transparent' ? mainBg : bodyBg;

        return {
          h1Font: h1 ? getComputedStyle(h1).fontFamily : '',
          bodyFont: getComputedStyle(document.body).fontFamily,
          groundBg,
          cardBg: card ? getComputedStyle(card).backgroundColor : '',
        };
      }, route.cardTestId);

      expect(
        typographyAndSurfaces.h1Font,
        `${scheme} ${route.path}: h1 must use Bricolage Grotesque`,
      ).toMatch(/Bricolage Grotesque/i);
      expect(
        typographyAndSurfaces.bodyFont,
        `${scheme} ${route.path}: body must use Instrument Sans`,
      ).toMatch(/Instrument Sans/i);
      expect(
        typographyAndSurfaces.groundBg,
        `${scheme} ${route.path}: page ground must differ from raised card surface`,
      ).not.toBe(typographyAndSurfaces.cardBg);

      await expectAxeClean(page, `[REQ-channel-036.S3] ${scheme} ${route.path}`);
    }
  }
});
