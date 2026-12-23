import { UI, TID } from '../src/shared/ui';
import { expect, test } from './support/fixtures.js';
import { expectTokenForms } from './support/oracles.js';
import { apiUrl, createFinanceChannel, createSeries, toast } from './support/series.js';

/**
 * Journey for the Series list page itself (`REQ-series-ui-001`, `REQ-series-013`,
 * `REQ-series-ui-003`, `REQ-series-ui-009`), complementing the create/edit journey.
 *
 * Everything runs against the real API and web of the isolation slot: the series are seeded over
 * HTTP and the browser then reads the list exactly as the owner would, so the status vocabulary and
 * the sidebar's disabled explanation are proved on the rendered page rather than in a double.
 */
test('[REQ-series-ui-003.S1] [REQ-series-ui-008.S1] the list labels every plan status and reads No plan for none', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'List statuses');
  const titles = {
    none: 'Status None',
    drafting: 'Status Drafting',
    proposed: 'Status Proposed',
    approved: 'Status Approved',
    failed: 'Status Failed',
  } as const;
  for (const title of Object.values(titles)) {
    await createSeries(request, channel.id, { title, episodeCount: 3 });
  }
  // The deterministic fake model cannot hold a plan in every status at once, so the real list
  // answers and only `planStatus` is rewritten, matched to each seeded title.
  await page.route(
    (url) => url.pathname.endsWith(`/channels/${channel.id}/series`),
    async (route) => {
      const request = route.request();
      if (request.method() !== 'GET' || !['fetch', 'xhr'].includes(request.resourceType())) {
        return route.fallback();
      }
      const response = await route.fetch();
      const body = (await response.json()) as { title: string; planStatus: string }[];
      for (const [status, title] of Object.entries(titles)) {
        const series = body.find((item) => item.title === title);
        if (series) series.planStatus = status;
      }
      await route.fulfill({ response, json: body });
    },
  );
  await page.goto(`/channels/${channel.id}/series`);
  await expect(
    page.getByRole(UI.seriesListHeading.role, { name: UI.seriesListHeading.name }),
  ).toBeVisible();

  const rows = page.getByTestId(TID.seriesRow);
  await expect(rows).toHaveCount(5);
  // Every card carries its own status word, never a bare dot or a count.
  const labels = {
    none: 'No plan',
    drafting: 'Drafting',
    proposed: 'Proposed',
    approved: 'Approved',
    failed: 'Failed',
  } as const;
  for (const [status, title] of Object.entries(titles)) {
    const pill = rows.filter({ hasText: title }).getByTestId(TID.entityStatusBadge);
    await expect(pill).toHaveText(labels[status as keyof typeof labels]);
    await expect(pill).toHaveAttribute('data-status', status);
  }
  await expect(page.getByText('None', { exact: true })).toHaveCount(0);
  // Dot-pill status, Phosphor icons and no actor text on the list (REQ-series-ui-008.S1).
  await expectTokenForms(page, 'series list');
});

test('[REQ-series-ui-009.S2] [REQ-series-ui-010.S6] a created series closes, toasts concise copy and opens the series', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'List toast copy');
  await page.goto(`/channels/${channel.id}/series`);
  await page.getByRole(UI.newSeriesButton.role, { name: UI.newSeriesButton.name }).first().click();
  const dialog = page.getByRole(UI.newSeriesModal.role, { name: UI.newSeriesModal.name });
  await dialog.getByLabel('Series title').fill('Concise copy');
  await dialog.getByRole('button', { name: 'Create series' }).click();
  await expect(dialog).toBeHidden();
  const settled = toast(page, 'Series created');
  await expect(settled).toBeVisible();
  // `<Thing> created` only: the sentence carries no count the owner did not ask for.
  await expect(settled).toHaveText('Series created');
  // A creation dialog navigates to its result (P2-R5): the new series' own detail opens.
  await expect(page).toHaveURL(/\/channels\/[^/]+\/series\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Concise copy' })).toBeVisible();
});

test('[REQ-series-ui-001.S3] [REQ-series-ui-009.S3] the disabled Series row explains itself on focus and sends nothing', async ({
  page,
}) => {
  await page.goto('/channels');
  const series = page.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
  await expect(series).toHaveAttribute('aria-disabled', 'true');
  // No layer opens without deliberate activation: the tooltip is absent until the row is focused.
  await expect(page.getByRole(UI.seriesNavNoChannel.role)).toHaveCount(0);
  await series.focus();
  await expect(page.getByRole(UI.seriesNavNoChannel.role)).toHaveText(UI.seriesNavNoChannel.name);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/channels$/);
  // The row stays the only explanation: no page-level copy repeats it.
  await expect(page.getByText('Select a channel first')).toHaveCount(1);
});

test('[REQ-series-ui-001.S4] selecting a channel enables the row for that channel', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Row follows pick');
  await page.goto('/channels');
  const series = page.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
  await page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name }).click();
  await page
    .getByRole(UI.channelSwitcherOption(channel.name).role, {
      name: channel.name,
    })
    .click();
  await expect(series).toHaveAttribute('href', `/channels/${channel.id}/series`);
  await expect(series).not.toHaveAttribute('aria-disabled', 'true');
});

/** The address of the API under test, so a seeded channel can be read back over HTTP. */
test('[REQ-series-ui-001.S5] a channel switch from a series route keeps the page kind', async ({
  page,
  request,
}) => {
  const first = await createFinanceChannel(request, 'Kind first');
  const second = await createFinanceChannel(request, 'Kind second');
  await page.goto(`/channels/${first.id}/series`);
  await expect(
    page.getByRole(UI.seriesListHeading.role, { name: UI.seriesListHeading.name }),
  ).toBeVisible();
  await page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name }).click();
  await page.getByRole(UI.channelSwitcherOption(second.name).role, { name: second.name }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${second.id}/series$`));
  await expect(page.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // Channel detail has no Series section: only the list route renders the series list heading.
  await page.goto(`/channels/${second.id}`);
  await expect(
    page.getByRole(UI.seriesListHeading.role, { name: UI.seriesListHeading.name }),
  ).toHaveCount(0);
  expect(apiUrl()).toContain('http');
});

/** Owner review 2026-12-22 (`RULE-entity-list`, `RULE-style-order`): one list look for both entities. */
test('[REQ-series-ui-001.S1] a series card and its avatar tile are drawn exactly like a channel card', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Twin Lists');
  await createSeries(request, channel.id, { title: 'Twin Series', episodeCount: 3 });
  const look = async (path: string, testId: string) => {
    await page.goto(path);
    const card = page.getByTestId(testId).first();
    await expect(card).toBeVisible();
    return card.evaluate((el) => {
      const avatar = el.querySelector('[aria-hidden="true"]')!;
      const placeholder = avatar.firstElementChild ?? avatar;
      const cardStyle = getComputedStyle(el);
      return {
        cardWidth: Math.round(el.getBoundingClientRect().width),
        cardPadding: cardStyle.padding,
        cardRadius: cardStyle.borderRadius,
        avatarWidth: Math.round(avatar.getBoundingClientRect().width),
        avatarBackground: getComputedStyle(placeholder).backgroundColor,
        avatarColour: getComputedStyle(placeholder).color,
        avatarFont: getComputedStyle(placeholder).fontSize,
      };
    });
  };
  const channelLook = await look('/channels', TID.channelCard);
  // 17px comes from the card's own CSS module: Mantine's default here means its stylesheet loaded
  // last and overrides ours on every page (`RULE-style-order`).
  expect(channelLook).toMatchObject({ avatarWidth: 48, avatarFont: '17px' });
  expect(await look(`/channels/${channel.id}/series`, TID.seriesRow)).toEqual(channelLook);
});
