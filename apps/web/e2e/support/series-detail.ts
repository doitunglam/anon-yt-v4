import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { TID, UI } from '../../src/shared/ui/lib/test-ids.js';
import { expect } from './fixtures.js';
import { apiUrl } from './series.js';

/**
 * Locators of the Studio desk Series detail page (`specs/changes/series/ui-ids.md`), for the web-e2e
 * journeys. Every locator is a registered role + name or test id, scoped to its named region — no
 * CSS class, element structure or `#id` (the old `support/series.ts` card/badge locators read the
 * pre-guideline markup and are not used by the detail journeys any more).
 */

interface Identity {
  role: string;
  name: string;
}

/** A registered identity in `scope`, matched exactly (`Show more` never matches `Show more in …`). */
export function byId(scope: Page | Locator, id: Identity): Locator {
  return scope.getByRole(id.role as Parameters<Page['getByRole']>[0], {
    name: id.name,
    exact: true,
  });
}

export const statusPill = (page: Page): Locator => page.getByTestId(TID.entityStatusBadge);
export const activity = (page: Page): Locator => page.getByTestId(TID.seriesActivity);
export const planSection = (page: Page): Locator => byId(page, UI.seriesPlanSection);
export const checklistSection = (page: Page): Locator => byId(page, UI.seriesChecklistSection);
export const episodesSection = (page: Page): Locator => byId(page, UI.plannedEpisodesSection);
export const checklistRows = (page: Page): Locator =>
  checklistSection(page).getByTestId(TID.checklistRow);
export const episodeRows = (page: Page): Locator =>
  episodesSection(page).getByTestId(TID.episodeRow);
export const ideaRows = (page: Page): Locator =>
  byId(page, UI.proposedSlate).getByTestId(TID.proposedIdeaRow);
export const editSeriesModal = (page: Page): Locator => byId(page, UI.editSeriesModal);
export const reworkModal = (page: Page): Locator => byId(page, UI.reworkPlanModal);
export const toastWith = (page: Page, text: string | RegExp): Locator =>
  page.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }).getByText(text);

/** The sidebar `Series` row (`seriesNav`, shell area), scoped to the app navigation. */
export const seriesNavLink = (page: Page): Locator =>
  page.getByTestId(TID.appNavbar).getByRole('link', { name: 'Series', exact: true });

/** Opens a Series detail page and waits for its one `h1`. */
export async function openSeriesDetail(
  page: Page,
  channelId: string,
  seriesId: string,
  title: string,
): Promise<void> {
  await page.goto(`/channels/${channelId}/series/${seriesId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** Waits until the dot status pill reads `label` (`No plan`, `Drafting`, …). */
export async function expectSeriesStatus(page: Page, label: string): Promise<void> {
  await expect(statusPill(page)).toHaveText(label);
}

/** Clicks Generate plan and waits for the `series.startPlan` response. */
export async function generatePlan(page: Page, seriesId: string): Promise<void> {
  const started = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/series/${seriesId}/plan`) && response.request().method() === 'POST',
  );
  await byId(page, UI.generatePlanButton).click();
  await started;
}

/** Opens Rework plan, types `notes` and clicks Start rework. */
export async function startRework(page: Page, notes: string): Promise<void> {
  await byId(page, UI.reworkPlanButton).first().click();
  const modal = reworkModal(page);
  await byId(modal, UI.reworkNotesInput).fill(notes);
  await byId(modal, UI.startReworkButton).click();
}

/** Replaces the channel's series-level field definitions, with their actor and description. */
export async function saveSeriesFields(
  request: APIRequestContext,
  channelId: string,
  definitions: Array<{ label: string; filledBy: 'owner' | 'ai'; instruction: string }>,
): Promise<Array<{ key: string; label: string }>> {
  const current = (await (await request.get(`${apiUrl()}/channels/${channelId}`)).json()) as {
    fieldDefinitions: Array<{ level: string }>;
  };
  const response = await request.put(`${apiUrl()}/channels/${channelId}/fields/series`, {
    data: {
      channelId,
      level: 'series',
      definitions: definitions.map((definition) => ({
        label: definition.label,
        kind: 'text',
        filledBy: definition.filledBy,
        instruction: definition.instruction,
        givenTo: [],
      })),
      baseDefinitions: current.fieldDefinitions.filter(
        (definition) => definition.level === 'series',
      ),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const updated = (await response.json()) as {
    fieldDefinitions: Array<{ key: string; label: string; level: string; removed: boolean }>;
  };
  return updated.fieldDefinitions.filter((d) => d.level === 'series' && !d.removed);
}

/** Sets the series' own field values (owner write), keyed by field key. */
export async function saveSeriesValues(
  request: APIRequestContext,
  channelId: string,
  seriesId: string,
  values: Record<string, string>,
): Promise<void> {
  const response = await request.put(
    `${apiUrl()}/channels/${channelId}/field-values/series/${seriesId}`,
    { data: { channelId, level: 'series', entityId: seriesId, values } },
  );
  expect(response.ok(), await response.text()).toBe(true);
}

/**
 * Rewrites every read of one series in the browser: the real API answers and `mutate` edits the
 * body. Used for checklist states the deterministic fake model cannot reach (an unpassed latest
 * round on a proposed plan, a note long enough to truncate).
 */
export async function rewriteSeriesReads(
  page: Page,
  seriesId: string,
  mutate: (body: Record<string, unknown>) => void,
): Promise<void> {
  await page.route(
    (url) => url.pathname.endsWith(`/series/${seriesId}`),
    async (route) => {
      const request = route.request();
      const isApiRead =
        request.method() === 'GET' && ['fetch', 'xhr'].includes(request.resourceType());
      if (!isApiRead) return route.fallback();
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      mutate(body);
      await route.fulfill({ response, json: body });
    },
  );
}
