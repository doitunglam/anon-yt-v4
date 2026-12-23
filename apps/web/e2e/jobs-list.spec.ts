import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/fixtures.js';
import { e2eSlot } from './support/stack.js';

const at = '2026-12-01T09:00:00.000Z';
const run = { status: 'completed', createdAt: at, updatedAt: at };
const named = {
  ...run,
  runId: 'r_named',
  kind: 'episode',
  episodeId: 'ep_1',
  episodeTitle: 'Named run',
  channelName: 'Money Desk',
  seriesTitle: 'Rates explained',
};
const lone = { ...run, runId: 'r_lone', prompt: 'Lone run' };

/** The list is stubbed so that both kinds of row are on screen with fixed words. */
async function openJobs(page: Page, width: number): Promise<void> {
  await page.route(`${e2eSlot().apiUrl}/jobs`, (route) =>
    route.fulfill({ json: [named, lone], headers: { 'access-control-allow-origin': '*' } }),
  );
  await page.setViewportSize({ width, height: 720 });
  await page.goto('/jobs');
}

async function box(target: Locator) {
  const bounds = await target.boundingBox();
  expect(bounds).not.toBeNull();
  return { ...bounds!, bottom: bounds!.y + bounds!.height, middle: bounds!.y + bounds!.height / 2 };
}

const row = (page: Page, title: string) => page.getByRole('article').filter({ hasText: title });
const text = (page: Page, title: string, words: string) =>
  row(page, title).getByText(words, { exact: true });

test('[UIC-B3] a job without a channel or series has its title in line with its status on desktop', async ({
  page,
}) => {
  await openJobs(page, 1440);

  const title = await box(text(page, 'Lone run', 'Lone run'));
  const status = await box(text(page, 'Lone run', 'Completed'));
  expect(Math.abs(title.middle - status.middle)).toBeLessThanOrEqual(1);

  // Equal rows (RULE-row-rhythm), so the list does not move when a row's names change.
  const loneCard = await box(row(page, 'Lone run'));
  const namedCard = await box(row(page, 'Named run'));
  expect(Math.abs(loneCard.height - namedCard.height)).toBeLessThanOrEqual(1);
});

test('[UIC-B3] a job without a channel or series leaves no blank line on a 320px phone', async ({
  page,
}) => {
  await openJobs(page, 320);

  const title = await box(text(page, 'Lone run', 'Lone run'));
  const status = await box(text(page, 'Lone run', 'Completed'));
  const subject = await box(text(page, 'Named run', 'Money Desk · Rates explained'));
  const namedStatus = await box(text(page, 'Named run', 'Completed'));
  // No more room between title and status than a named row has under its second line.
  expect(status.y - title.bottom).toBeLessThanOrEqual(namedStatus.y - subject.bottom + 1);
  expect(status.y).toBeGreaterThanOrEqual(title.bottom);

  // The lone title keeps its 44px touch target (RULE-responsive).
  const link = await box(page.getByRole('link', { name: 'Lone run' }));
  expect(link.height).toBeGreaterThanOrEqual(44);
});
