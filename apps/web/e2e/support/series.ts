import type { APIRequestContext, Locator, Page } from '@playwright/test';
import pg from 'pg';
import { expect } from './fixtures.js';
import { e2eSlot } from './stack.js';

/**
 * Fixtures and locators shared by the Series journeys (`specs/changes/series/test-plan.md` §2).
 *
 * Everything here drives the real stack: series are seeded over the API of the isolation slot, and
 * the browser then creates, plans, approves, reworks and deletes them exactly as the owner would.
 * The one helper that reaches past HTTP is the row gate below, which holds a Postgres write lock so
 * a journey can watch a real `drafting` run instead of racing it.
 */

/** One page's view of a Series detail page. */
export interface SeriesPage {
  page: Page;
  channelId: string;
  seriesId: string;
}

export interface CreateSeriesOptions {
  title: string;
  topic?: string;
  episodeCount?: number;
}

export interface FinancialChannel {
  id: string;
  name: string;
}

/** Base URL of the API the web app under test talks to. */
export function apiUrl(): string {
  return e2eSlot().apiUrl;
}

/** Creates a finance channel (owner-approved `series-plan` output, valid plan). */
export async function createFinanceChannel(
  request: APIRequestContext,
  name: string,
): Promise<FinancialChannel> {
  const response = await request.post(`${apiUrl()}/channels`, {
    data: { name, niche: 'finance', requestId: crypto.randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as FinancialChannel;
}

/** Creates a custom channel, whose empty output plan is refused with `"No outputs"`. */
export async function createCustomChannel(
  request: APIRequestContext,
  name: string,
): Promise<FinancialChannel> {
  const response = await request.post(`${apiUrl()}/channels`, {
    data: { name, niche: 'custom', requestId: crypto.randomUUID() },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as FinancialChannel;
}

/** Sets the `series-plan` output type's approver by switching its whole step's review mode. */
export async function setTopicStepApprover(
  request: APIRequestContext,
  channelId: string,
  mode: 'owner' | 'auto',
): Promise<void> {
  const response = await request.put(`${apiUrl()}/channels/${channelId}/review-map/topic`, {
    data: { channelId, step: 'topic', mode },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

/**
 * Replaces the channel's `series`-level custom field definitions with `definitions`, based on the
 * definitions the channel currently reports. Answering the stored (active and soft-removed) list
 * lets a journey both create a field and soft-remove one.
 */
export async function saveSeriesFieldDefinitions(
  request: APIRequestContext,
  channelId: string,
  definitions: Array<{ key?: string; label: string; kind: 'text' | 'lines' }>,
): Promise<{ key: string; removed: boolean }[]> {
  const current = await request.get(`${apiUrl()}/channels/${channelId}`);
  const detail = (await current.json()) as {
    fieldDefinitions: Array<{
      key: string;
      label: string;
      level: string;
      kind: string;
      filledBy: string;
      instruction: string;
      givenTo: string[];
      removed: boolean;
    }>;
  };
  const baseDefinitions = detail.fieldDefinitions.filter((definition) => definition.level === 'series');
  const response = await request.put(`${apiUrl()}/channels/${channelId}/fields/series`, {
    data: {
      channelId,
      level: 'series',
      definitions: definitions.map((definition) => ({
        ...(definition.key === undefined ? {} : { key: definition.key }),
        label: definition.label,
        kind: definition.kind,
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
      })),
      baseDefinitions,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const updated = (await response.json()) as {
    fieldDefinitions: Array<{ key: string; level: string; removed: boolean }>;
  };
  return updated.fieldDefinitions.filter((definition) => definition.level === 'series');
}

/** Seeds a series over the API; the browser then drives it. */
export async function createSeries(
  request: APIRequestContext,
  channelId: string,
  options: CreateSeriesOptions,
): Promise<{ id: string; title: string }> {
  const response = await request.post(`${apiUrl()}/channels/${channelId}/series`, {
    data: {
      title: options.title,
      topic: options.topic ?? '',
      episodeCount: options.episodeCount ?? 3,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { id: string; title: string };
}

/** What `series.get` reports for one series, as a journey asserts on it. */
export interface SeriesState {
  planStatus: 'none' | 'drafting' | 'proposed' | 'approved' | 'failed';
  activeRunId: string | null;
  plan: { premise: string; promise: string; episodes: unknown[] } | null;
  reviewRun: {
    passed: boolean;
    rounds: Array<{
      round: number;
      allPassed: boolean;
      checks: Array<{ criterion: string; passed: boolean; note: string }>;
    }>;
  } | null;
  failedTask: string | null;
  failedError: string | null;
  fieldDefinitions: Array<{ key: string; label: string }>;
  fieldValues: Record<string, string | string[]>;
  episodes: Array<{ order: number; status: string; title: string; question: string; pitch: string }>;
}

/** Reads one series over the API (the server's own state, never the page's). */
export async function readSeries(
  request: APIRequestContext,
  seriesId: string,
): Promise<SeriesState> {
  const response = await request.get(`${apiUrl()}/series/${seriesId}`);
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as SeriesState;
}

/** The channel's activity summary, as `channels.get` reports it. */
export async function readChannelActivity(
  request: APIRequestContext,
  channelId: string,
): Promise<{ producing: boolean; waitingCount: number; activeItemsCount: number }> {
  const response = await request.get(`${apiUrl()}/channels/${channelId}`);
  expect(response.ok(), await response.text()).toBe(true);
  const detail = (await response.json()) as {
    activity: { producing: boolean; waitingCount: number; activeItemsCount: number };
  };
  return detail.activity;
}

/** The status badge in a Series detail header. */
export function statusBadge(page: Page): Locator {
  return page.locator('.badge').first();
}

/** The card a heading belongs to, so an assertion is scoped to the card it is about. */
export function card(page: Page, heading: string): Locator {
  return page.locator('.card').filter({ has: page.getByRole('heading', { name: heading }) });
}

/** The "Planned Episodes" card. */
export function plannedEpisodes(page: Page): Locator {
  return card(page, 'Planned Episodes');
}

/** The "Series Plan Checklist" card. */
export function checklist(page: Page): Locator {
  return card(page, 'Series Plan Checklist');
}

/** The "Live planning progress" card, whose list items are the live task steps. */
export function liveSteps(page: Page): Locator {
  return page.locator('section[aria-label="Live planning progress"] li');
}

/** The toast region (`role="status"`) holding one message. */
export function toast(page: Page, text: string | RegExp): Locator {
  return page.getByRole('status').getByText(text);
}

/** Opens a Series detail page and waits for the header to render. */
export async function openSeries(
  page: Page,
  channelId: string,
  seriesId: string,
  title: string,
): Promise<void> {
  await page.goto(`/channels/${channelId}/series/${seriesId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** Waits until the page's status badge reads `label`. */
export async function expectStatus(page: Page, label: string): Promise<void> {
  await expect(statusBadge(page)).toHaveText(label);
}

/**
 * Holds the series row's write lock, so the run that was just started stays in `drafting` until
 * `release()` is called.
 *
 * The plan job's first committed write is a compare-and-set on that row, so every task after the
 * click blocks in Postgres rather than racing the assertion. This is a gate on the real database,
 * not a sleep: `start()` resolves only once the lock is actually held. Call it after the click that
 * starts the run — the API's own `startPlan` takes the same row lock, so taking this one first would
 * block the click itself.
 */
export interface RowGate {
  release(): Promise<void>;
  end(): Promise<void>;
}

export async function holdSeriesRow(seriesId: string): Promise<RowGate> {
  const client = new pg.Client({ connectionString: e2eSlot().databaseUrl });
  await client.connect();
  await client.query('BEGIN');
  await client.query('SELECT id FROM series WHERE id = $1 FOR UPDATE', [seriesId]);

  let released = false;
  return {
    async release() {
      if (released) return;
      released = true;
      await client.query('COMMIT');
    },
    async end() {
      if (!released) {
        released = true;
        await client.query('ROLLBACK').catch(() => undefined);
      }
      await client.end();
    },
  };
}

/**
 * Drops the page's open `series.planEvents` connection the way a lost connection does:
 * `window.stop()` aborts every in-flight request, including the SSE stream. The app then has to
 * reconnect on its own, with the last seq it saw.
 */
export async function dropLiveStream(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.stop();
  });
}

/**
 * Records every `series.planEvents` request the browser makes, path only, so a journey can assert
 * on the reconnects (a bare call, then one carrying `afterSeq`).
 */
export function recordPlanEventRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/plan/events')) {
      requests.push(request.url().replace(/^https?:\/\/[^/]+/, ''));
    }
  });
  return requests;
}
