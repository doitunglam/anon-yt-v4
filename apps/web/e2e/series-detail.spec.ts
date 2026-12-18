import type { Locator, Page } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import {
  PAIRWISE_CONTEXTS,
  VIEWPORTS,
  formatContext,
  openContextPage,
} from './support/contexts.js';
import {
  expectAllStateOracles,
  expectModalFooterVisible,
  expectNoCounts,
  expectNoHoverOnlyLayers,
  expectNoInnerScrollbars,
  expectPaintedEllipsis,
  expectRowRhythm,
  expectToastsClearOfDialog,
  expectTokenForms,
} from './support/oracles.js';
import {
  apiUrl,
  createCustomChannel,
  createFinanceChannel,
  createSeries,
  readSeries,
} from './support/series.js';
import {
  activity,
  byId,
  checklistRows,
  checklistSection,
  editSeriesModal,
  episodeRows,
  episodesSection,
  expectSeriesStatus,
  generatePlan,
  ideaRows,
  openSeriesDetail,
  reworkModal,
  rewriteSeriesReads,
  saveSeriesFields,
  saveSeriesValues,
  seriesNavLink,
  toastWith,
} from './support/series-detail.js';
import { STRESS_URL_VALUE } from './support/profiles.js';
import { clearToasts } from './support/app.js';
import { expect, test } from './support/fixtures.js';

/**
 * Series detail journeys on the Studio desk template (`REQ-series-014`, `REQ-series-ui-002..010`):
 * profile and field ownership, Edit series (multi-section editor: stays open clean), Rework plan
 * (trigger dialog: closes with a page toast), the sidebar-active rule that replaced Breadcrumbs
 * (P2-R2), click-only explanations, and the shared quality oracles in every reachable state across
 * the pairwise contexts. Data comes from the real API of the isolation slot.
 */

const LONG_TITLE = 'Hidden balance sheets of the largest listed retailers and their lease notes';

async function seedProposed(
  request: Parameters<typeof createFinanceChannel>[0],
  name: string,
  title = 'Detail Journey',
) {
  const channel = await createFinanceChannel(request, name);
  // A series field filled by the agent needs a Series `fields` output on Topic, or the channel's
  // plan is refused (`MISSING_FIELDS_OUTPUT`, REQ-series-002.S3/REQ-series-ui-004 M2) and the page
  // correctly keeps `Generate plan` disabled.
  await addSeriesFieldsOutput(request, channel.id);
  const fields = await saveSeriesFields(request, channel.id, [
    {
      label: 'Target audience',
      filledBy: 'owner',
      instruction: 'Who every episode is written for.',
    },
    { label: 'Hook style', filledBy: 'ai', instruction: 'How each episode opens.' },
  ]);
  const series = await createSeries(request, channel.id, { title, topic: 'Lease accounting' });
  return { channel, series, fields };
}

/** Adds the Series `fields` output on Topic to the channel's plan, keeping every existing type. */
async function addSeriesFieldsOutput(
  request: Parameters<typeof createFinanceChannel>[0],
  channelId: string,
): Promise<void> {
  const current = (await (await request.get(`${apiUrl()}/channels/${channelId}`)).json()) as {
    outputPlan: { types: Array<Record<string, unknown>>; salvage: string };
  };
  const response = await request.put(`${apiUrl()}/channels/${channelId}/output-plan`, {
    data: {
      types: [
        ...current.outputPlan.types,
        {
          name: 'Series fields',
          kind: 'fields',
          step: 'topic',
          brief: 'Fill the series-level fields the agent owns.',
          checklist: [],
          partChecklist: [],
          approver: 'agent',
          settings: {},
        },
      ],
      salvage: current.outputPlan.salvage,
      basePlan: current.outputPlan,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function driveToProposed(page: Page, channelId: string, seriesId: string, title: string) {
  await openSeriesDetail(page, channelId, seriesId, title);
  await generatePlan(page, seriesId);
  await expectSeriesStatus(page, 'Proposed');
  // The `Plan started` toast sits over the profile's action row for its whole auto-close window; a
  // journey that clicks `Approve plan`, `Rework plan` or `Delete series…` next dismisses it first
  // instead of clicking through an opaque notice.
  await clearToasts(page);
}

test('[REQ-series-014.S5] no Breadcrumbs: the sidebar Series row is the current page on series detail and leads back to the list', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Sidebar Active');
  const series = await createSeries(request, channel.id, { title: 'Back To List' });
  await openSeriesDetail(page, channel.id, series.id, 'Back To List');

  await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toHaveCount(0);
  const nav = seriesNavLink(page);
  await expect(nav).toHaveAttribute('aria-current', 'page');
  await expect(nav).toHaveAttribute('href', `/channels/${channel.id}/series`);
  await nav.click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}/series$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Series' })).toBeVisible();
});

test('[REQ-series-014.S4] a series on a refused channel cannot generate a plan and links to the production plan', async ({
  page,
  request,
}) => {
  const channel = await createCustomChannel(request, 'Refused Plan');
  const series = await createSeries(request, channel.id, { title: 'Cannot Start' });
  await openSeriesDetail(page, channel.id, series.id, 'Cannot Start');

  await expectSeriesStatus(page, 'No plan');
  await expect(page.getByText('Channel output plan is not ready: No outputs')).toBeVisible();
  await expect(byId(page, UI.generatePlanButton)).toBeDisabled();
  await byId(page, UI.channelPlanLink).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channel.id}#production-plan$`));
});

test('[REQ-series-ui-002.S1] [REQ-series-ui-002.S2] [REQ-series-ui-003.S3] [REQ-series-ui-004.S4] the profile shows the series fields; Add value opens Edit series on that field; markers are icon-only', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Profile Fields');
  await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');

  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByTestId(TID.profileFieldItem)).toHaveCount(2);
  await byId(page, UI.profileFieldInfoButton('Target audience')).click();
  await expect(page.getByTestId(TID.infoTipPopover)).toContainText(
    'Who every episode is written for.',
  );
  await page.keyboard.press('Escape');

  await byId(page, UI.addFieldValueButton('Hook style')).click();
  const modal = editSeriesModal(page);
  await expect(byId(modal, UI.attributeValueInput('Hook style'))).toBeFocused();
  const aiRow = modal.getByTestId(TID.seriesFieldRow).filter({ hasText: 'Hook style' });
  await expect(byId(aiRow, UI.actorAgentIcon)).toBeVisible();
  await expect(aiRow.getByText('Agent', { exact: true })).toHaveCount(0);
  const ownerRow = modal.getByTestId(TID.seriesFieldRow).filter({ hasText: 'Target audience' });
  await expect(byId(ownerRow, UI.actorYouIcon)).toBeVisible();

  await byId(modal, UI.attributeValueInput('Hook style')).fill('Cold open on a number');
  await byId(modal, UI.saveSeriesChangesButton).click();
  await expect(toastWith(page, 'Series saved')).toBeVisible();
  const stored = await readSeries(request, series.id);
  expect(Object.values(stored.fieldValues)).toContain('Cold open on a number');
});

test('[REQ-series-ui-004.S1] [REQ-series-ui-004.S2] [REQ-series-ui-010.S6] Edit series saves basics and fields, stays open clean with its ToastSlot, and confirms a dirty close', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Edit Series');
  await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');

  await byId(page, UI.editSeriesButton).click();
  const modal = editSeriesModal(page);
  await expect(modal.getByText('No changes')).toBeVisible();
  await byId(modal, UI.seriesTitleInput).fill('Detail Journey Renamed');
  await byId(modal, UI.attributeValueInput('Target audience')).fill('Credit analysts');

  await page.keyboard.press('Escape');
  await byId(modal, UI.keepEditingButton).click();
  await expect(byId(modal, UI.seriesTitleInput)).toHaveValue('Detail Journey Renamed');

  await byId(modal, UI.saveSeriesChangesButton).click();
  await expect(toastWith(page, 'Series saved')).toBeVisible();
  await expect(modal).toBeVisible();
  await expect(modal.getByText('No changes')).toBeVisible();
  await expectToastsClearOfDialog(page, 'Edit series saved');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Detail Journey Renamed' }),
  ).toBeVisible();

  const stored = await readSeries(request, series.id);
  expect(stored).toMatchObject({ planStatus: 'none' });
  expect(Object.values(stored.fieldValues)).toContain('Credit analysts');
});

test('[REQ-series-ui-004.S6] Edit series edits series-level values only; episode-level fields wait for Stage 4', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Episode Fields');
  const current = (await (await request.get(`${apiUrl()}/channels/${channel.id}`)).json()) as {
    fieldDefinitions: Array<{ level: string }>;
  };
  const response = await request.put(`${apiUrl()}/channels/${channel.id}/fields/episode`, {
    data: {
      channelId: channel.id,
      level: 'episode',
      definitions: [
        { label: 'Episode hook', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      baseDefinitions: current.fieldDefinitions.filter((d) => d.level === 'episode'),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);

  await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');
  await byId(page, UI.editSeriesButton).click();
  const modal = editSeriesModal(page);
  await expect(modal.getByTestId(TID.seriesFieldRow)).toHaveCount(2);
  await expect(byId(modal, UI.attributeValueInput('Episode hook'))).toHaveCount(0);
});

test('[REQ-series-ui-004.S3] [REQ-series-ui-010.S1] Edit series is full-screen at 320 with no horizontal scrolling', async ({
  browser,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Mobile Editor', LONG_TITLE);
  const session = await openContextPage(
    browser,
    PAIRWISE_CONTEXTS.find((c) => c.id === 'CTX-02')!,
  );
  try {
    const page = session.page;
    await openSeriesDetail(page, channel.id, series.id, LONG_TITLE);
    await byId(page, UI.editSeriesButton).click();
    const box = await editSeriesModal(page).boundingBox();
    expect(box).toMatchObject({ x: 0, width: VIEWPORTS.mobile320.width });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await session.close();
  }
});

test('[REQ-series-ui-006.S2] [REQ-series-ui-010.S6] [REQ-series-ui-005.S2] Rework plan closes with a page toast and the page follows the new run; Review plan resolves to the plan', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Rework Journey');
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');

  await byId(activity(page), UI.reviewPlanLink).click();
  await expect(byId(page, UI.seriesPlanSection)).toBeInViewport();

  const before = (await readSeries(request, series.id)).activeRunId;
  await byId(page, UI.reworkPlanButton).first().click();
  await byId(reworkModal(page), UI.reworkNotesInput).fill('Sharper angle on pensions');
  await byId(reworkModal(page), UI.startReworkButton).click();
  await expect(reworkModal(page)).toHaveCount(0);
  await expect(toastWith(page, 'Rework started')).toBeVisible();
  await expect(activity(page)).toBeVisible();
  await expect
    .poll(async () => (await readSeries(request, series.id)).activeRunId)
    .not.toBe(before);
});

test('[REQ-series-ui-003.S2] [REQ-series-ui-009.S1] explanations open by click or Enter only and Escape returns focus', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Explain Click');
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');

  const info = byId(page, UI.seriesPlanInfoButton);
  await info.hover();
  await expectNoHoverOnlyLayers(page, 'series plan info at hover');
  await info.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId(TID.infoTipPopover)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.infoTipPopover)).toHaveCount(0);
  await expect(info).toBeFocused();
});

test('[REQ-series-ui-010.S3] the list and the detail show their rows and offer no actions menu, reorder grip or review switch', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'No Row Controls');
  // Four series so the list has rows behind its own disclosure, and one approved series with real
  // planned episodes for the detail's rows.
  for (let index = 1; index <= 3; index += 1) {
    await createSeries(request, channel.id, { title: `Quiet Row ${index}` });
  }

  await page.goto(`/channels/${channel.id}/series`);
  const listRows = page.getByTestId(TID.seriesRow);
  await expect(listRows.first()).toBeVisible();
  await expect(listRows).toHaveCount(3);
  await expect(page.getByRole('button', { name: /^Reorder / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Move (up|down)/ })).toHaveCount(0);
  await expect(page.getByRole('listitem').getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);

  await driveToProposed(page, channel.id, series.id, 'Detail Journey');
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(episodeRows(page)).toHaveCount(3);

  await expect(page.getByRole('button', { name: /^Reorder / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Move (up|down)/ })).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);
  // The row's one control is its own disclosure, collapsed at rest — never a reorder grip, a row
  // menu or a review switch (`REQ-series-ui-010.S3`).
  // P4-R3: the planned-episode row's one disclosure is its caret toggle.
  const episode = episodeRows(page).first();
  await expect(episode.getByTestId(TID.rowToggle)).toHaveAttribute('aria-expanded', 'false');
  await expect(episode.getByRole('menuitem')).toHaveCount(0);
  const checkRow = checklistRows(page).first();
  await expect(checkRow.getByRole('button')).toHaveCount(1);
  await expect(checkRow.getByTestId(TID.rowToggle)).toHaveAttribute('aria-expanded', 'false');
  await expect(checkRow.getByRole('menuitem')).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);
});

test('[REQ-series-ui-007.S1] [REQ-series-ui-009.S2] [UIC-H7] proposed and approved rows keep one rhythm and the page shows no counts', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Rows Rhythm');
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');

  await expectRowRhythm(ideaRows(page), { label: 'Proposed slate ideas' });
  await expectRowRhythm(checklistRows(page), { label: 'Checklist rows' });
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(toastWith(page, 'Plan approved')).toBeVisible();
  await expect(episodeRows(page)).toHaveCount(3);
  await expectRowRhythm(episodeRows(page), { label: 'Planned episode rows' });
  await expectNoCounts(page, 'approved series detail');
});

interface ReviewRound {
  round: number;
  allPassed: boolean;
  checks: Array<{ criterion: string; passed: boolean; note: string }>;
}

test('[REQ-series-ui-006.S4] a proposed plan whose latest checklist failed offers no Approve plan and materializes nothing', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Unpassed Plan');
  await rewriteSeriesReads(page, series.id, (body) => {
    const review = body.reviewRun as { passed: boolean; rounds: ReviewRound[] } | null;
    if (!review) return;
    review.passed = false;
    const latest = review.rounds[review.rounds.length - 1]!;
    latest.allPassed = false;
    latest.checks[0] = { ...latest.checks[0]!, passed: false, note: 'Episodes 2 and 3 overlap' };
  });
  const approves: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/approve')) approves.push(req.url());
  });
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');

  await expect(byId(checklistRows(page).first(), UI.checkFailedIcon)).toBeVisible();
  await expect(checklistSection(page).getByText('Episodes 2 and 3 overlap')).toBeVisible();
  await expect(byId(page, UI.approvePlanButton)).toHaveCount(0);
  await expect(episodeRows(page)).toHaveCount(0);
  expect(approves).toEqual([]);
  expect((await readSeries(request, series.id)).episodes).toHaveLength(0);
});

test('[REQ-series-ui-007.S3] a truncated checklist note expands by click or Enter without an inner scrollbar or hover layer', async ({
  page,
  request,
}) => {
  const longNote = 'Cite the footnote numbers in each pitch so the viewer can follow the filing. '
    .repeat(8)
    .trim();
  const { channel, series } = await seedProposed(request, 'Long Note');
  await rewriteSeriesReads(page, series.id, (body) => {
    const review = body.reviewRun as { rounds: ReviewRound[] } | null;
    const latest = review?.rounds[review.rounds.length - 1];
    if (latest) latest.checks[0] = { ...latest.checks[0]!, note: longNote };
  });
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');

  // The row itself is the disclosure (`TID.rowToggle`): one real button per row, no second control
  // behind a clamp and no hover layer.
  const more = checklistRows(page).first().getByTestId(TID.rowToggle);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.hover();
  await expectNoHoverOnlyLayers(page, 'truncated note at hover');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const note = checklistSection(page).getByText(longNote);
  await expect(note).toBeVisible();
  const fits = await note.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
  expect(fits, 'the expanded note shows in full without an inner scrollbar').toBe(true);
  await expectNoInnerScrollbars(page, 'expanded checklist note');
});

test('[REQ-series-ui-007.M1] a failed check opens its note from the row on a phone as well as a desktop', async ({
  page,
  request,
}) => {
  const note = 'Episodes 2 and 3 both open on the same 10-K, so the series says one thing twice.';
  const { channel, series } = await seedProposed(request, 'Failed Note');
  await rewriteSeriesReads(page, series.id, (body) => {
    const review = body.reviewRun as { rounds: ReviewRound[] } | null;
    const latest = review?.rounds[review.rounds.length - 1];
    if (latest) latest.checks[0] = { ...latest.checks[0]!, passed: false, note };
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');
  for (const [width, height] of [
    [375, 667],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');
    const row = checklistRows(page).first();
    const toggle = row.getByTestId(TID.rowToggle);
    const noteText = checklistSection(page).getByText(note);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Below `sm` the note is optional trailing text at rest — hidden, never gone (`S2`).
    await expect(noteText)[width < 576 ? 'toBeHidden' : 'toBeVisible']();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(noteText).toBeVisible();
    const fits = await noteText.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
    expect(fits, `the note shows in full at ${width}px without an inner scrollbar`).toBe(true);
    await expectNoInnerScrollbars(page, `expanded failed check at ${width}px`);
  }
});

test('[REQ-series-ui-008.S2] a slate idea and a planned episode open to their full question on a phone and a desktop', async ({
  page,
  request,
}) => {
  const { channel, series } = await seedProposed(request, 'Row Rows');
  await page.setViewportSize({ width: 1440, height: 900 });
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');
  const idea = (await readSeries(request, series.id)).plan!.episodes[0] as { question: string };
  for (const [width, height] of [
    [375, 667],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');
    const row = ideaRows(page).first();
    const toggle = row.getByTestId(TID.rowToggle);
    const question = row.getByText(idea.question.slice(0, 40), { exact: false });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(question)[width < 576 ? 'toBeHidden' : 'toBeVisible']();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(question).toBeVisible();
    await expectNoInnerScrollbars(page, `expanded slate idea at ${width}px`);
  }

  // Approve, so the planned episodes materialize, and read their row the same way.
  await page.setViewportSize({ width: 1440, height: 900 });
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(episodeRows(page)).toHaveCount(3);
  const episode = (await readSeries(request, series.id)).episodes[0]!;
  for (const [width, height] of [
    [375, 667],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await expectSeriesStatus(page, 'Approved');
    // P4-R3: the row's one disclosure is its caret toggle; the full question opens in the detail
    // under the row.
    const row = episodeRows(page).first();
    const toggle = row.getByTestId(TID.rowToggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const question = row.getByText(episode.question.slice(0, 40), { exact: false });
    await expect(question)[width < 576 ? 'toBeHidden' : 'toBeVisible']();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(
      episodesSection(page).getByText(episode.question, { exact: true }).last(),
    ).toBeVisible();
    await expectNoInnerScrollbars(page, `expanded episode at ${width}px`);
  }
});

/**
 * An opened multi-line row keeps at least an `xs` block gap between its last painted text line and
 * the divider its own border draws (`RULE-align`, P2-R8).
 */
async function expectOpenRowGap(row: Locator, where: string): Promise<void> {
  const [rowBox, measured] = await Promise.all([
    row.boundingBox(),
    row.evaluate((el) => {
      // The lowest painted text line of the row itself: a hidden trailing cell (a phone's optional
      // question) paints nothing, so it can never stand in for the text the owner is reading.
      let bottom = Number.NEGATIVE_INFINITY;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = (node.textContent ?? '').trim();
        const parent = node.parentElement;
        if (text && parent) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of Array.from(range.getClientRects())) {
            if (rect.width > 2 && rect.height > 2) bottom = Math.max(bottom, rect.bottom);
          }
        }
        node = walker.nextNode();
      }
      // The control carries the caller's grid and its block padding; the episode row is its own
      // control, while a list item wraps it.
      const control = el.matches('[data-expanded]') ? el : el.querySelector('[data-expanded]');
      const style = control ? getComputedStyle(control) : null;
      return {
        // The control's own block padding is the `xs` token as the browser resolves it (Mantine's
        // tokens are `calc()`s of `--mantine-scale`, so the declared variable is not a plain length).
        xs: style ? Number.parseFloat(style.paddingBlockStart) : Number.NaN,
        lastTextBottom: bottom,
        rowBottom: el.getBoundingClientRect().bottom,
      };
    }),
  ]);
  expect(rowBox, `${where}: the opened row has a box`).not.toBeNull();
  expect(measured.lastTextBottom, `${where}: the opened row paints its text`).toBeGreaterThan(0);
  expect(measured.xs, `${where}: the xs token resolves to a length`).toBeGreaterThan(0);
  // The row grew past its resting line: the text it now shows wraps.
  expect(
    rowBox!.height,
    `${where}: the opened row is taller than its one resting line`,
  ).toBeGreaterThan(44);
  const gap = measured.rowBottom - measured.lastTextBottom;
  expect(
    gap,
    `${where}: an opened row keeps an xs (${measured.xs}px) gap between its last text line and the divider, got ${gap}px`,
  ).toBeGreaterThanOrEqual(measured.xs - 1);
}

test('[REQ-series-ui-007.S3] [REQ-series-ui-008.S2] every repeated row shows its caret, turns it when opened and keeps an xs gap above the divider at 320, 375 and 1440', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const longNote =
    'Cite the footnote numbers in each pitch so the viewer can read the filing beside the episode. '
      .repeat(6)
      .trim();
  const longQuestion =
    'How do operating lease liabilities hide inside the footnotes of every listed retailer, and what does the cash-flow statement admit only in passing? '
      .repeat(3)
      .trim();
  const { channel, series } = await seedProposed(request, 'Row Disclosure');
  await rewriteSeriesReads(page, series.id, (body) => {
    const review = body.reviewRun as {
      rounds: Array<{ checks: Array<Record<string, unknown>> }>;
    } | null;
    const latest = review?.rounds.at(-1);
    if (latest) latest.checks[0] = { ...latest.checks[0], note: longNote };
    const plan = body.plan as { episodes: Array<Record<string, unknown>> } | null;
    const idea = plan?.episodes[0];
    if (plan && idea) plan.episodes[0] = { ...idea, question: longQuestion };
    const episodes = body.episodes as Array<Record<string, unknown>> | undefined;
    const episode = episodes?.[0];
    if (episodes && episode) episodes[0] = { ...episode, question: longQuestion };
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await driveToProposed(page, channel.id, series.id, 'Detail Journey');

  /**
   * One row: its caret is visible and turns when the row opens, the opened text keeps the block gap,
   * and the caret never becomes a second control (`nestedButtons` counts the controls inside the row).
   */
  async function expectDisclosedRow(
    row: Locator,
    toggle: Locator,
    where: string,
    nestedButtons: number,
  ): Promise<void> {
    const caret = row.getByTestId(TID.rowCaret);
    await expect(caret, `${where}: shows its disclosure caret`).toBeVisible();
    await expect(caret).toHaveAttribute('aria-hidden', 'true');
    const closed = await caret.evaluate((el) => getComputedStyle(el).transform);
    expect(closed, `${where}: a closed row points its caret along the row`).not.toBe('none');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(caret, `${where}: the caret turns when the row opens`).toHaveCSS(
      'transform',
      'none',
    );
    await expectOpenRowGap(row, where);
    await expect(row.getByRole('button')).toHaveCount(nestedButtons);
  }

  for (const [width, height] of [
    [375, 667],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');

    const checkRow = checklistRows(page).first();
    await expectDisclosedRow(
      checkRow,
      checkRow.getByTestId(TID.rowToggle),
      `checklist row at ${width}px`,
      1,
    );

    const ideaRow = ideaRows(page).first();
    await expectDisclosedRow(
      ideaRow,
      ideaRow.getByTestId(TID.rowToggle),
      `slate idea at ${width}px`,
      1,
    );
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  await expect(episodeRows(page)).toHaveCount(3);

  const firstEpisode = (await readSeries(request, series.id)).episodes[0]!;

  for (const [width, height] of [
    [320, 640],
    [375, 667],
    [768, 1024],
    [992, 900],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await expectSeriesStatus(page, 'Approved');
    // P4-R3 (approved layout): the row carries the title link, the pill, `Produce` and the caret
    // toggle as siblings; the toggle is the row's one disclosure.
    const episodeRow = episodeRows(page).first();
    const toggle = episodeRow.getByTestId(TID.rowToggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const where = `planned episode at ${width}px`;
    const caret = toggle.getByTestId(TID.rowCaret);
    await expect(caret, `${where}: shows its disclosure caret`).toBeVisible();
    await expect(caret).toHaveAttribute('aria-hidden', 'true');
    // The row at rest: its siblings still share one rhythm, so the width work below never grew a row.
    // Below `md` the approved P4-R3 row is two lines (title, then pill / Produce / caret) and a
    // title may clamp to two lines, so one-line and equal-height checks apply from `md` up.
    const inline = width >= 992;
    // Below `md` line 2 (pill / Produce / caret) follows line 1 (the title) within the `xs` token,
    // as the browser resolves it: nothing reserves empty height between the two lines.
    const xsToken = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.paddingTop = 'var(--mantine-spacing-xs)';
      document.body.appendChild(probe);
      const value = Number.parseFloat(getComputedStyle(probe).paddingTop);
      probe.remove();
      return value;
    });
    await expectRowRhythm(episodeRows(page), {
      label: `${where} at rest`,
      singleLine: inline,
      heights: inline,
      ...(inline ? {} : { lineGapMax: xsToken }),
    });
    const pill = episodeRow.getByText('Planned', { exact: true });
    /**
     * The pill's column is the pill's own width (P2-R11): the shared pill keeps its full form — the
     * dot and its padding — so its cell must match the pill, never take width from the title.
     */
    const [pillCellBox, pillBadgeBox, titleBox, orderBox] = await Promise.all([
      episodeRow.getByTestId(TID.episodePillCell).boundingBox(),
      episodeRow.getByTestId(TID.episodePill).boundingBox(),
      episodeRow.getByText(firstEpisode.title, { exact: true }).boundingBox(),
      episodeRow.getByText(`#${firstEpisode.order}`, { exact: true }).boundingBox(),
    ]);
    for (const [name, box] of [
      ['the Planned pill cell', pillCellBox],
      ['the Planned pill', pillBadgeBox],
      ['the title cell', titleBox],
      ['the order cell', orderBox],
    ] as const) {
      expect(box, `${where}: ${name} has a box`).not.toBeNull();
    }
    // The pill keeps its full form (P2-R11) in the shared status column, which is fixed so mixed
    // pills line up across rows (P4-R3/P4-R2): the cell never squeezes the pill or truncates it.
    expect(
      pillCellBox!.width,
      `${where}: the Planned pill's column holds the whole pill`,
    ).toBeGreaterThanOrEqual(pillBadgeBox!.width - 1);
    const pillTruncated = await episodeRow
      .getByTestId(TID.episodePill)
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(pillTruncated, `${where}: the Planned pill text is never truncated`).toBe(false);
    // The title keeps its P2-R11 floor at every width: on its own line below `md`, beside the
    // pill from `md` up (992 is the inline boundary itself).
    expect(titleBox!.width, `${where}: the title's column keeps at least 90px`).toBeGreaterThanOrEqual(
      90,
    );
    // The order never clips, whatever the contract allows an episode count to reach.
    const orderClipped = await episodeRow
      .getByText(`#${firstEpisode.order}`, { exact: true })
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(orderClipped, `${where}: the episode number is not clipped`).toBe(false);

    if (!inline) {
      // Below `md` the row is two lines: the number and title on line 1, then the pill, `Produce`
      // and the caret toggle on line 2.
      const [titleLine, pillLine, toggleLine] = await Promise.all([
        episodeRow.getByText(firstEpisode.title, { exact: true }).boundingBox(),
        pill.boundingBox(),
        toggle.boundingBox(),
      ]);
      expect(titleLine, `${where}: the title has a box`).not.toBeNull();
      expect(pillLine!.y, `${where}: the pill sits on line 2`).toBeGreaterThanOrEqual(
        titleLine!.y + titleLine!.height - 1,
      );
      expect(toggleLine!.y, `${where}: the caret toggle sits on line 2`).toBeGreaterThanOrEqual(
        titleLine!.y + titleLine!.height - 1,
      );
    }

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // The opened detail shows the full pitch, with no control inside the detail text.
    const pitch = episodesSection(page).getByText(firstEpisode.pitch, { exact: true });
    await expect(pitch, `${where}: the opened detail shows the pitch`).toBeVisible();
    const opened = await pitch.evaluate((el) => {
      const item = el.closest('li')!;
      let bottom = Number.NEGATIVE_INFINITY;
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        if ((node.textContent ?? '').trim()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of Array.from(range.getClientRects())) {
            if (rect.width > 2 && rect.height > 2) bottom = Math.max(bottom, rect.bottom);
          }
        }
        node = walker.nextNode();
      }
      // The `xs` token as the browser resolves it (Mantine's tokens are `calc()`s).
      const probe = document.createElement('div');
      probe.style.paddingTop = 'var(--mantine-spacing-xs)';
      item.appendChild(probe);
      const xs = Number.parseFloat(getComputedStyle(probe).paddingTop);
      probe.remove();
      // The question and the pitch are two paragraphs: the pitch starts an `xs` gap below the
      // question's last painted line.
      const question = el.previousElementSibling;
      const lineBox = (node: Element): DOMRect[] => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return Array.from(range.getClientRects()).filter((r) => r.width > 2 && r.height > 2);
      };
      const questionBottom = question
        ? Math.max(...lineBox(question).map((r) => r.bottom))
        : Number.NaN;
      const pitchTop = Math.min(...lineBox(el).map((r) => r.top));
      return {
        xs,
        paragraphGap: pitchTop - questionBottom,
        gap: item.getBoundingClientRect().bottom - bottom,
        buttonsInDetail: el.parentElement!.querySelectorAll('button, [role="button"]').length,
      };
    });
    expect(
      opened.gap,
      `${where}: the opened item keeps an xs (${opened.xs}px) gap below its last text line, got ${opened.gap}px`,
    ).toBeGreaterThanOrEqual(opened.xs - 1);
    expect(opened.buttonsInDetail, `${where}: no button inside the opened detail text`).toBe(0);
    expect(
      opened.paragraphGap,
      `${where}: the pitch paragraph starts an xs (${opened.xs}px) gap below the question, got ${opened.paragraphGap}px`,
    ).toBeGreaterThanOrEqual(opened.xs - 1);
  }
});

test('[REQ-series-ui-004.S3] on a phone every Edit series field can be scrolled clear of the sticky footer', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  // More fields than a phone shows at once, each with a long instruction and value (`stress`).
  const channel = await createFinanceChannel(request, 'Phone Fields');
  const definitions = Array.from({ length: 6 }, (_, index) => ({
    label: `Sourcing note ${index + 1}`,
    filledBy: 'owner' as const,
    instruction:
      'Where this series sources the filing data and which footnote number each claim cites on air.',
  }));
  const fields = await saveSeriesFields(request, channel.id, definitions);
  const series = await createSeries(request, channel.id, {
    title: 'Phone Fields',
    topic: 'Operating leases',
    episodeCount: 6,
  });
  await saveSeriesValues(
    request,
    channel.id,
    series.id,
    Object.fromEntries(
      fields.map((field, index) => [
        field.key,
        `Filing note ${index + 1}: the annual report states the lease liability once in the notes and again in the cash-flow statement, with the maturity table split five ways.`,
      ]),
    ),
  );

  for (const [width, height] of [
    [320, 640],
    [375, 667],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openSeriesDetail(page, channel.id, series.id, 'Phone Fields');
    await byId(page, UI.editSeriesButton).click();
    const modal = editSeriesModal(page);
    await expect(modal).toBeVisible();
    const fullScreen = await modal.evaluate(
      (el) => el.closest('[data-full-screen]')?.getAttribute('data-full-screen') ?? null,
    );
    expect(fullScreen, `at ${width}px: Edit series is full screen`).toBe('true');

    // Keyboard only: `Tab` from the first control until the last field's own value cell holds focus,
    // which is the moment the form has to bring that field into view.
    const lastField = byId(modal, UI.attributeValueInput(fields.at(-1)!.label));
    for (let presses = 0; presses < 80; presses += 1) {
      if (await lastField.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(lastField, `at ${width}px: the last field takes keyboard focus`).toBeFocused();

    const fieldBox = await lastField.boundingBox();
    const saveBox = await byId(modal, UI.saveSeriesChangesButton).boundingBox();
    expect(fieldBox, `at ${width}px: the last field has a box`).not.toBeNull();
    expect(saveBox, `at ${width}px: the footer's save action has a box`).not.toBeNull();
    expect(
      fieldBox!.y,
      `at ${width}px: the last field starts inside the viewport`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      fieldBox!.y + fieldBox!.height,
      `at ${width}px: the focused last field is fully visible above the sticky footer`,
    ).toBeLessThanOrEqual(saveBox!.y + 1);

    // The form is longer than the phone: it scrolled to the field, and only its own full-viewport
    // layer scrolls — no nested scrollbar, and the page behind never moves.
    const form = await page.evaluate((rootId) => {
      const el = document.querySelector(`[data-testid="${rootId}"]`);
      return el
        ? { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, scrollTop: el.scrollTop }
        : null;
    }, TID.modalViewportRoot);
    expect(form, `at ${width}px: the editor's full-viewport layer exists`).not.toBeNull();
    expect(form!.scrollHeight, `at ${width}px: the fields do not fit at rest`).toBeGreaterThan(
      form!.clientHeight,
    );
    expect(
      form!.scrollTop,
      `at ${width}px: focusing the last field scrolled the form`,
    ).toBeGreaterThan(0);
    await expectModalFooterVisible(page, `Edit series at ${width}px`);
    await expectNoInnerScrollbars(page, `Edit series at ${width}px`);
    expect(
      await page.evaluate(() => window.scrollY),
      `at ${width}px: the page behind stays fixed`,
    ).toBe(0);

    // A clean draft closes without a confirmation, so the next width starts from the page.
    await page.keyboard.press('Escape');
    await expect(editSeriesModal(page)).toHaveCount(0);
  }
});

test('[REQ-channel-015.S5] a success toast does not close itself while the pointer rests on it', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Toast Hover');
  const series = await createSeries(request, channel.id, { title: 'Toast Watch', episodeCount: 3 });
  await openSeriesDetail(page, channel.id, series.id, 'Toast Watch');
  await generatePlan(page, series.id);

  const started = toastWith(page, 'Plan started');
  await expect(started).toBeVisible();
  await started.hover();
  // The toast closes itself after five seconds; on hover its countdown pauses, so a reader is never
  // left guessing at a notice that vanished mid-word (`REQ-channel-015.S5`).
  await page.waitForTimeout(7_000);
  await expect(started).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(started).toHaveCount(0, { timeout: 10_000 });

  // Let the run this test started finish, so the queue is empty for the next journey.
  await expectSeriesStatus(page, 'Proposed');
});

test('[REQ-series-ui-008.S3] Edit series value cells rest on one painted ellipsis and wrap fully, top-aligned, while edited', async ({
  page,
  request,
}) => {
  const { channel, series, fields } = await seedProposed(request, 'Attribute Cells');
  const audience = fields.find((f) => f.label === 'Target audience')!;
  await saveSeriesValues(request, channel.id, series.id, { [audience.key]: STRESS_URL_VALUE });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSeriesDetail(page, channel.id, series.id, 'Detail Journey');
  await byId(page, UI.editSeriesButton).click();
  const modal = editSeriesModal(page);
  const row = modal.getByTestId(TID.seriesFieldRow).filter({ hasText: 'Target audience' });
  const value = byId(row, UI.attributeValueInput('Target audience'));

  await expect(row).toHaveAttribute('data-expanded', 'false');
  const rest = await expectPaintedEllipsis(value, 'Target audience value at rest');
  expect(rest.scrollWidth).toBeGreaterThan(rest.clientWidth);

  await value.click();
  await expect(row).toHaveAttribute('data-expanded', 'true');
  await expect(value).toHaveValue(STRESS_URL_VALUE);
  const fits = await value.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
  // `start` and the legacy `flex-start` alias align the same content the same way; Chrome reports
  // the modern keyword back unchanged (it serialises `flex-start` as `flow-start`), so the page
  // declares `start` and this reads it.
  const align = await row.evaluate((el) => getComputedStyle(el).alignItems);
  expect({ fits, align }).toEqual({ fits: true, align: 'start' });
});

for (const spec of PAIRWISE_CONTEXTS) {
  test(`[REQ-series-ui-002.S4] [REQ-series-ui-008.S1] [REQ-series-ui-008.S2] [REQ-series-ui-010.S1] [UIC-H7] detail states pass the quality oracles in ${formatContext(spec)}`, async ({
    browser,
    request,
  }) => {
    // Every repeated row now exposes its own disclosure control, and each of the five states runs
    // the hover oracles over every control: the same checks, more controls to walk.
    test.setTimeout(120_000);
    const title = spec.profile === 'stress' ? LONG_TITLE : 'Context Detail';
    const { channel, series } = await seedProposed(request, `Ctx ${spec.id}`, title);
    const session = await openContextPage(browser, spec);
    try {
      const page = session.page;
      await driveToProposed(page, channel.id, series.id, title);
      await expectAllStateOracles(page, spec, 'proposed at rest', { axe: true });
      await expectTokenForms(page, `${spec.id} proposed at rest`);
      await expectRowRhythm(checklistRows(page), { label: `${spec.id} checklist rows` });
      await expectRowRhythm(ideaRows(page), { label: `${spec.id} slate ideas` });

      await byId(page, UI.deleteSeriesButton).click();
      await expectAllStateOracles(page, spec, 'delete confirming in place');
      await byId(page, UI.cancelDeleteButton).click();

      await byId(page, UI.editSeriesButton).click();
      await expect(editSeriesModal(page)).toBeVisible();
      await expectAllStateOracles(page, spec, 'Edit series open');
      await page.keyboard.press('Escape');
      await expect(editSeriesModal(page)).toHaveCount(0);

      await byId(page, UI.reworkPlanButton).first().click();
      await byId(reworkModal(page), UI.reworkNotesInput).fill('A note');
      await expectAllStateOracles(page, spec, 'Rework plan dirty');
      expect(session.errors).toEqual([]);
    } finally {
      await session.close();
    }
  });
}
