import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { openChannelDetail, openEditChannelModal } from './support/app.js';
import {
  byId,
  checklistRows,
  episodeRows,
  expectSeriesStatus,
  generatePlan,
  ideaRows,
  openSeriesDetail,
} from './support/series-detail.js';
import { createFinanceChannel, createSeries } from './support/series.js';

/**
 * Real-browser regression tests for `RULE-inside-press-keeps-open`:
 * clicking non-focusable content inside an open/editing region (Key agents see `<Code>`,
 * ChannelSwitcher dropdown padding, and opened Series disclosure row text) keeps the region open.
 */

test('[RULE-inside-press-keeps-open] AttributeTable stays in edit mode when pressing Key agents see and enters edit mode when pressing a resting row cell', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Inside Click Channel',
    niche: 'finance',
    description: 'Plain-English filings.',
  });

  await openChannelDetail(page, channel.id, 'Inside Click Channel');
  const modal = await openEditChannelModal(page);
  const rows = modal.getByTestId(TID.attributeRow);
  const first = rows.nth(0);
  const second = rows.nth(1);

  await first.getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }).click();
  await expect(first).toHaveAttribute('data-expanded', 'true');

  // Click non-focusable Key agents see label and <Code> text inside the editing row.
  await first.getByText('Key agents see', { exact: true }).click();
  await expect(first).toHaveAttribute('data-expanded', 'true');
  await first.getByText('target-audience', { exact: true }).click();
  await expect(first).toHaveAttribute('data-expanded', 'true');

  // Click a read-only part (the trailing cell padding box, avoiding buttons) of a resting row.
  const secondActionCell = second.getByRole('cell').last();
  const cellBox = await secondActionCell.boundingBox();
  expect(cellBox).not.toBeNull();
  await page.mouse.click(cellBox!.x + 2, cellBox!.y + 2);
  await expect(second).toHaveAttribute('data-expanded', 'true');
  await expect(first).toHaveAttribute('data-expanded', 'false');

  // Click outside the table (non-focusable heading) -> collapses editing row.
  await modal.getByRole('heading', { name: 'Channel fields' }).click();
  await expect(second).toHaveAttribute('data-expanded', 'false');
});

test('[RULE-inside-press-keeps-open] ChannelSwitcher stays open when clicking empty notice or dropdown padding', async ({
  page,
  channelsApi,
}) => {
  const channel = await channelsApi.create({
    name: 'Alpha Channel',
    niche: 'custom',
    description: 'Test channel.',
  });

  await page.goto(`/channels/${channel.id}`);
  const switcher = page.getByRole(UI.channelSwitcher.role, { name: UI.channelSwitcher.name });
  await switcher.click();
  await switcher.fill('zzz-no-match');

  const empty = page.getByText('No channel by that name', { exact: true });
  await expect(empty).toBeVisible();
  await empty.click();
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await expect(switcher).toHaveValue('zzz-no-match');

  // Click the outer 4px padding of the dropdown container (just outside the listbox inside the dropdown).
  const listbox = page.getByRole('listbox', { name: UI.channelSwitcher.name });
  const box = await listbox.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + 2, box!.y - 2);
  await expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await expect(switcher).toHaveValue('zzz-no-match');

  // Click outside on the page heading area -> closes and restores current channel label.
  await page.mouse.click(10, 120);
  await expect(switcher).toHaveAttribute('aria-expanded', 'false');
  await expect(switcher).toHaveValue('Alpha Channel');
});

test('[RULE-inside-press-keeps-open] Series checklist, proposed-idea, and planned-episode disclosures stay open when clicking opened text', async ({
  page,
  request,
}) => {
  const channel = await createFinanceChannel(request, 'Inside Click Series');
  const series = await createSeries(request, channel.id, {
    title: 'Inside Click Series',
    topic: 'Lease accounting',
  });
  await openSeriesDetail(page, channel.id, series.id, 'Inside Click Series');
  await generatePlan(page, series.id);
  await expectSeriesStatus(page, 'Proposed');

  // Checklist row
  const checkRow = checklistRows(page).first();
  const checkToggle = checkRow.getByTestId(TID.rowToggle);
  await checkToggle.click();
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'true');
  await checkToggle.click({ position: { x: 40, y: 12 } });
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'true');
  await checkRow.getByTestId(TID.rowCaret).click();
  await expect(checkToggle).toHaveAttribute('aria-expanded', 'false');

  // Proposed slate idea row
  const ideaRow = ideaRows(page).first();
  const ideaToggle = ideaRow.getByTestId(TID.rowToggle);
  await ideaToggle.click();
  await expect(ideaToggle).toHaveAttribute('aria-expanded', 'true');
  await ideaToggle.click({ position: { x: 40, y: 12 } });
  await expect(ideaToggle).toHaveAttribute('aria-expanded', 'true');
  await ideaRow.getByTestId(TID.rowCaret).click();
  await expect(ideaToggle).toHaveAttribute('aria-expanded', 'false');

  // Approve -> Planned episode row
  await byId(page, UI.approvePlanButton).click();
  await expectSeriesStatus(page, 'Approved');
  const episodeRow = episodeRows(page).first();
  await episodeRow.click();
  await expect(episodeRow).toHaveAttribute('aria-expanded', 'true');
  await episodeRow.click({ position: { x: 40, y: 12 } });
  await expect(episodeRow).toHaveAttribute('aria-expanded', 'true');
  await episodeRow.getByTestId(TID.rowCaret).click();
  await expect(episodeRow).toHaveAttribute('aria-expanded', 'false');
});
