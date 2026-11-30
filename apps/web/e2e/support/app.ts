import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.js';

/**
 * Locators and waits shared by the Channel journeys. They name what the owner sees (a card, a step
 * row, an output item, a toast) so a journey reads like the test plan and a markup change breaks
 * one place instead of six.
 */

/** The overview card of one channel, matched by its name button. */
export function channelCard(page: Page, name: string): Locator {
  return page
    .locator('.channel-card')
    .filter({ has: page.getByRole('button', { name, exact: true }) });
}

/** One step row of the Outputs & Review Map card. */
export function stepRow(page: Page, step: string): Locator {
  return page
    .locator('.step-row')
    .filter({ has: page.getByRole('button', { name: `Toggle ${step} review` }) });
}

/** One output item, matched by its exact name. */
export function outputItem(page: Page, name: string): Locator {
  return page.locator('.output-item').filter({
    has: page.locator('.output-item__name', { hasText: new RegExp(`^${name}$`) }),
  });
}

/** The card with one heading, so a badge or a summary is read inside the card it belongs to. */
export function card(page: Page, heading: string): Locator {
  return page.locator('.card').filter({ has: page.getByRole('heading', { name: heading }) });
}

/** The Description & Channel Values card. */
export function descriptionCard(page: Page): Locator {
  return card(page, 'Description & Channel Values');
}

/** The Custom Fields card. */
export function customFieldsCard(page: Page): Locator {
  return card(page, 'Custom Fields');
}

/** The form field that wraps one labelled input, so a badge can be read next to its input. */
export function formField(page: Page, label: string): Locator {
  return page.locator('.form-field').filter({ has: page.getByLabel(label, { exact: true }) });
}

/**
 * The toast whose message is exactly `message`.
 *
 * The match is whole — `Saved` never matches the `Fields saved` or `Output plan saved` toast that a
 * second write may still have on screen — so stacked toasts can never make the locator ambiguous
 * (Playwright's strict mode would otherwise fail the assertion).
 */
export function toastMessage(page: Page, message: string): Locator {
  return page.getByRole('status').getByText(message, { exact: true });
}

/**
 * The newest toast that shows exactly `message`: a second save of the same kind repeats the message
 * while the first toast is still on screen, and the region appends, so the last one is the owner's.
 */
export function newestToast(page: Page, message: string): Locator {
  return toastMessage(page, message).last();
}

/** Opens a channel's detail page and waits for its editor to be rendered. */
export async function openChannelDetail(
  page: Page,
  channelId: string,
  name?: string,
): Promise<void> {
  await page.goto(`/channels/${channelId}`);
  await expect(page.getByRole('heading', { level: 1, name: name ?? /./ })).toBeVisible();
  await expect(page.getByLabel(/Channel description/i)).toBeVisible();
}

/**
 * Closes every toast the owner has been shown, so a later assertion is decided only by the toast
 * the action under test produced (success toasts normally fade on their own after five seconds).
 */
export async function clearToasts(page: Page): Promise<void> {
  const dismiss = page.getByRole('button', { name: 'Dismiss notification' });
  for (let remaining = await dismiss.count(); remaining > 0; remaining -= 1) {
    await dismiss.first().click();
  }
  await expect(page.getByRole('status')).toHaveCount(0);
}

/**
 * Runs the app's real live-update path: the browser reports the connection came back, and TanStack
 * Query refetches every active query (`refetchOnReconnect`, its default). The page reads the server
 * again while its component state — the drafts — stays exactly as it was.
 */
export async function refetchOnReconnect(page: Page, channelId: string): Promise<void> {
  const read = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && response.url().endsWith(`/channels/${channelId}`),
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await read;
}
