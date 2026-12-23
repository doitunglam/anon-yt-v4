import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  apiUrl,
  countWaiting,
  holdRunRow,
  openEpisode,
  openSeries,
  plannedEpisodes,
  produceButton,
  readEpisode,
  readSeriesEpisodes,
  readSettings,
  seedApprovedSeries,
  setCap,
  toastMessage,
} from './support/video.js';
import type { Page } from '@playwright/test';
import type { RunGate } from './support/video.js';

let originalCap: number;
let startedEpisodes: string[] = [];

const UNCHANGED_ROUNDS = {
  seriesPlanReviewRounds: 3,
  playbookMoveReviewRounds: 3,
  episodeReviewRounds: 3,
};

test.beforeEach(async ({ request }) => {
  originalCap = (await readSettings(request)).episodesInProduction;
  startedEpisodes = [];
});

test.afterEach(async ({ request }) => {
  for (const episodeId of startedEpisodes) {
    await request.post(`${apiUrl()}/episodes/${episodeId}/cancel`, { data: {} }).catch(() => null);
  }
  startedEpisodes = [];
  await setCap(request, originalCap);
});

function episodeRow(page: Page, title: string) {
  return plannedEpisodes(page).getByTestId(TID.episodeRow).filter({ hasText: title });
}

/**
 * Journey 1 (specs/changes/video/test-plan.md §2): producing from the series' episode cards, the
 * cap queueing the rest with an honest line position, and `/settings` raising the cap so the next
 * episode starts — and the episode page the owner already has open follows it without a reload.
 *
 * The cap is enforced by the real `episode:admit` job and the real worker: `ep_1` keeps the only
 * production slot because its run's row is held, so `ep_2` and `ep_3` really are `waiting` behind it
 * (no sleep decides the window). Raising the cap admits `ep_2` on the server, and the episode page's
 * own polling shows it as `Producing`.
 */
test('[REQ-video-ui-002.S1] [REQ-video-ui-002.S2] [REQ-video-ui-009.S1] [REQ-video-018.S3] [REQ-video-018.S4] [REQ-video-018.S8] producing from the series cards queues behind the cap, and /settings raising the cap admits the next episode on the open tab', async ({
  context,
  page: tabA,
  request,
}) => {
  test.setTimeout(180_000);

  await setCap(request, 1);
  const seeded = await seedApprovedSeries(request, {
    name: 'Cap Queue',
    title: 'Capped',
    episodeCount: 3,
    ownerKinds: [],
    prefix: 'zz_c_journey1',
  });
  const [ep1, ep2, ep3] = seeded.episodes;
  startedEpisodes.push(ep1!.id, ep2!.id, ep3!.id);
  expect(await readSettings(request)).toEqual({ episodesInProduction: 1, ...UNCHANGED_ROUNDS });

  await openSeries(tabA, seeded.channel.id, seeded.seriesId, seeded.seriesTitle);

  // ---- 1. Three planned episodes: each row shows `Planned`, a Produce button and a link to its
  //         own episode page.
  await expect(plannedEpisodes(tabA).getByTestId(TID.episodeRow)).toHaveCount(3);
  for (const episode of seeded.episodes) {
    const row = episodeRow(tabA, episode.title);
    await expect(row.getByTestId(TID.episodePill)).toHaveText('Planned');
    await expect(
      row.getByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name }),
    ).toBeEnabled();
    await expect(
      row.getByRole(UI.episodeRowLink(episode.title).role, {
        name: UI.episodeRowLink(episode.title).name,
      }),
    ).toHaveAttribute('href', `/episodes/${episode.id}`);
  }

  // ---- 2. Produce `ep_1`. The request is answered only after the server committed, so the pending
  //         toast is observable: the card's Produce reports pending, then queued.
  const queue = await holdPlanQueue();
  let gate: RunGate | null = null;
  try {
    let heldProduce = false;
    let produceIntercepted!: () => void;
    const produceStarted = new Promise<void>((resolve) => {
      produceIntercepted = resolve;
    });
    let releaseProduce!: () => void;
    const produceGate = new Promise<void>((resolve) => {
      releaseProduce = resolve;
    });
    await tabA.route('**/episodes/*/produce', async (route) => {
      if (heldProduce) {
        await route.continue();
        return;
      }
      heldProduce = true;
      produceIntercepted();
      await produceGate;
      await route.continue();
    });

    await episodeRow(tabA, ep1!.title)
      .getByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name })
      .click();
    await produceStarted;
    await expect(toastMessage(tabA, 'Producing episode…')).toBeVisible();
    releaseProduce();
    await expect(toastMessage(tabA, 'Episode queued')).toBeVisible();
    await tabA.unroute('**/episodes/*/produce');

    // The API committed: the episode is queued on a real run, and only admission is still holding.
    const queued = await readEpisode(request, ep1!.id);
    expect(queued.activeRunId).not.toBeNull();
    expect(['waiting', 'producing']).toContain(queued.status);

    // ---- 3. Hold `ep_1`'s run row: admission still commits `producing`, but the job cannot claim
    //         the run, so `ep_1` keeps the one production slot for the rest of the journey.
    gate = await holdRunRow(queued.activeRunId!);
    await queue.release();
    await expect
      .poll(async () => (await readEpisode(request, ep1!.id)).status, { timeout: 30_000 })
      .toBe('producing');

    // ---- 4. Produce `ep_2` and `ep_3` from their cards: each reports queued, and neither is
    //         admitted because `ep_1` holds the only slot under the cap of 1.
    for (const episode of [ep2!, ep3!]) {
      const produced = tabA.waitForResponse(
        (response) =>
          response.url().endsWith(`/episodes/${episode.id}/produce`) &&
          response.request().method() === 'POST',
      );
      await episodeRow(tabA, episode.title)
        .getByRole(UI.produceEpisodeRow.role, { name: UI.produceEpisodeRow.name })
        .click();
      expect((await produced).status()).toBe(200);
      await expect(toastMessage(tabA, 'Episode queued').first()).toBeVisible();
      await expect(
        episodeRow(tabA, episode.title).getByRole(UI.produceEpisodeRow.role, {
          name: UI.produceEpisodeRow.name,
        }),
      ).toHaveCount(0);
    }

    const cards = await readSeriesEpisodes(request, seeded.seriesId);
    expect(cards.map((episode) => `${episode.order}:${episode.status}`)).toEqual([
      '1:producing',
      '2:waiting',
      '3:waiting',
    ]);
    expect(await countWaiting(seeded.seriesId)).toBe(2);

    // The cards say the same thing as the server, and Produce is offered only where it can be
    // used: every card carries the spec's exact wording, including the 1-based line position
    // `series.get` reports for a waiting episode (REQ-video-018 M3, REQ-video-002 M2).
    await expect(episodeRow(tabA, ep1!.title).getByTestId(TID.episodePill)).toHaveText('Producing');
    await expect(episodeRow(tabA, ep2!.title).getByTestId(TID.episodePill)).toHaveText(
      'Waiting · 1st in line',
    );
    await expect(episodeRow(tabA, ep3!.title).getByTestId(TID.episodePill)).toHaveText(
      'Waiting · 2nd in line',
    );
    for (const episode of seeded.episodes) {
      await expect(
        episodeRow(tabA, episode.title).getByRole(UI.produceEpisodeRow.role, {
          name: UI.produceEpisodeRow.name,
        }),
      ).toHaveCount(0);
      await expect(
        episodeRow(tabA, episode.title).getByRole(UI.episodeRowLink(episode.title).role, {
          name: UI.episodeRowLink(episode.title).name,
        }),
      ).toHaveAttribute('href', `/episodes/${episode.id}`);
    }
    // The queue order is the server's: `episodes.get` reports the 1-based position of each waiting
    // episode in ascending `requestedAt` order (REQ-video-002 M2).
    expect((await readEpisode(request, ep2!.id)).linePosition).toBe(1);
    expect((await readEpisode(request, ep3!.id)).linePosition).toBe(2);
    expect((await readEpisode(request, ep1!.id)).linePosition).toBeNull();

    // ---- 5. `tabA` opens `ep_2` while it can only wait: unified `Waiting · 1st in line` dot pill,
    //         and no action that would run it.
    await openEpisode(tabA, ep2!.id, ep2!.title);
    await expect(tabA.getByTestId(TID.entityStatusBadge)).toHaveText('Waiting · 1st in line');
    await expect(produceButton(tabA)).toHaveCount(0);
    await expect(
      tabA.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    ).toHaveCount(0);

    // ---- 6. `tabB` raises the cap to 2 on /settings: pending toast, success toast, and the new
    //         value survives a reload.
    const tabB = await context.newPage();
    await tabB.goto('/settings');
    const cap = tabB.getByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    await expect(cap).toHaveValue('1');

    let releaseSave: (() => void) | null = null;
    let saveIntercepted!: () => void;
    const saveStarted = new Promise<void>((resolve) => {
      saveIntercepted = resolve;
    });
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await tabB.route('**/production/settings', async (route) => {
      if (route.request().method() !== 'PUT') {
        await route.continue();
        return;
      }
      saveIntercepted();
      await saveGate;
      await route.continue();
    });
    await cap.fill('2');
    await tabB
      .getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name, exact: true })
      .click();
    await saveStarted;
    await expect(toastMessage(tabB, 'Saving production settings…')).toBeVisible();
    releaseSave!();
    await expect(toastMessage(tabB, 'Episodes in production set to 2')).toBeVisible();
    await tabB.unroute('**/production/settings');
    expect(await readSettings(request)).toEqual({ episodesInProduction: 2, ...UNCHANGED_ROUNDS });

    await tabB.reload();
    await expect(
      tabB.getByRole(UI.episodesInProductionInput.role, {
        name: UI.episodesInProductionInput.name,
      }),
    ).toHaveValue('2');

    // ---- 7. `ep_2` is admitted on the server; the episode page the owner left open follows it to
    //         `Producing` by itself, with no Approve or Rework on a running episode.
    await expect
      .poll(async () => (await readEpisode(request, ep2!.id)).status, { timeout: 30_000 })
      .toBe('producing');
    await expect(tabA.getByTestId(TID.entityStatusBadge)).toHaveText('Producing', {
      timeout: 30_000,
    });
    await expect(
      tabA.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    ).toHaveCount(0);
    await expect(
      tabA.getByTestId(TID.episodeStepSection('investigation')).getByRole('textbox'),
    ).toHaveCount(0);
    await expect(
      tabA.getByRole(UI.reworkStepModal.role, { name: UI.reworkStepModal.name }),
    ).toHaveCount(0);

    await tabB.close();
  } finally {
    await queue.release();
    if (gate) {
      await gate.release().catch(() => undefined);
      await gate.end();
    }
  }
});

test('[REQ-video-ui-002.S3] planned episode rows maintain row rhythm and pitch disclosure across 320px to 1440px', async ({
  page,
  request,
}) => {
  const seeded = await seedApprovedSeries(request, {
    name: 'Row Rhythm',
    title: 'Row Rhythm Series',
    episodeCount: 3,
    ownerKinds: [],
    prefix: 'zz_c_rhythm',
  });
  await openSeries(page, seeded.channel.id, seeded.seriesId, seeded.seriesTitle);

  const rows = plannedEpisodes(page).getByTestId(TID.episodeRow);
  await expect(rows).toHaveCount(3);

  for (const viewport of [
    { width: 320, height: 700 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow).toBe(false);

    const heights = await rows.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    );
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
  }

  const firstRowToggle = rows.first().getByTestId(TID.rowToggle);
  await expect(firstRowToggle).toHaveAttribute('aria-expanded', 'false');
  await firstRowToggle.click();
  await expect(firstRowToggle).toHaveAttribute('aria-expanded', 'true');
});
