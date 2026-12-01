import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  countWaiting,
  episodeHeader,
  holdRunRow,
  linePositionBadge,
  openEpisode,
  openSeries,
  plannedEpisodes,
  produceButton,
  readEpisode,
  readSeriesEpisodes,
  readSettings,
  seedApprovedSeries,
  seriesEpisodeCard,
  stepCard,
  toastMessage,
} from './support/video.js';
import type { RunGate } from './support/video.js';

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
test('[REQ-video-001.S1] [REQ-video-002.S3] [REQ-video-018.S3] [REQ-video-018.S4] [REQ-video-018.S8] producing from the series cards queues behind the cap, and /settings raising the cap admits the next episode on the open tab', async ({
  context,
  page: tabA,
  request,
}) => {
  test.setTimeout(180_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Cap Queue',
    title: 'Capped',
    episodeCount: 3,
    ownerKinds: [],
    prefix: 'zz_c_journey1',
  });
  const [ep1, ep2, ep3] = seeded.episodes;
  expect(await readSettings(request)).toEqual({ episodesInProduction: 1 });

  await openSeries(tabA, seeded.channel.id, seeded.seriesId, seeded.seriesTitle);

  // ---- 1. Three planned episodes: each card shows `Planned`, a Produce button and a link to its
  //         own episode page.
  await expect(plannedEpisodes(tabA).locator('ol > li')).toHaveCount(3);
  for (const episode of seeded.episodes) {
    const card = seriesEpisodeCard(tabA, episode.title);
    await expect(card.locator('.badge').first()).toHaveText('Planned');
    await expect(card.getByRole('button', { name: 'Produce' })).toBeEnabled();
    await expect(card.getByRole('link')).toHaveAttribute('href', `/episodes/${episode.id}`);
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

    await seriesEpisodeCard(tabA, ep1!.title).getByRole('button', { name: 'Produce' }).click();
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
      await seriesEpisodeCard(tabA, episode.title).getByRole('button', { name: 'Produce' }).click();
      expect((await produced).status()).toBe(200);
      await expect(toastMessage(tabA, 'Episode queued').first()).toBeVisible();
      await expect(
        seriesEpisodeCard(tabA, episode.title).getByRole('button', { name: 'Produce' }),
      ).toHaveCount(0);
    }

    const cards = await readSeriesEpisodes(request, seeded.seriesId);
    expect(cards.map((episode) => `${episode.order}:${episode.status}`)).toEqual([
      '1:producing',
      '2:waiting',
      '3:waiting',
    ]);
    expect(await countWaiting(seeded.seriesId)).toBe(2);

    // The cards say the same thing, and Produce is offered only where it can be used. (The card's
    // status label would carry the line position, but `series.get` never fills `linePosition`, so
    // the cards can only say `Waiting`; the position is proved through `episodes.get` below. See
    // the suspected defect reported with this journey.)
    await expect(seriesEpisodeCard(tabA, ep1!.title).locator('.badge').first()).toHaveText(
      'Producing',
    );
    await expect(seriesEpisodeCard(tabA, ep2!.title).locator('.badge').first()).toHaveText(
      'Waiting',
    );
    await expect(seriesEpisodeCard(tabA, ep3!.title).locator('.badge').first()).toHaveText(
      'Waiting',
    );
    for (const episode of seeded.episodes) {
      await expect(
        seriesEpisodeCard(tabA, episode.title).getByRole('button', { name: 'Produce' }),
      ).toHaveCount(0);
      await expect(seriesEpisodeCard(tabA, episode.title).getByRole('link')).toHaveAttribute(
        'href',
        `/episodes/${episode.id}`,
      );
    }
    // The queue order is the server's: `episodes.get` reports the 1-based position of each waiting
    // episode in ascending `requestedAt` order (REQ-video-002 M2).
    expect((await readEpisode(request, ep2!.id)).linePosition).toBe(1);
    expect((await readEpisode(request, ep3!.id)).linePosition).toBe(2);
    expect((await readEpisode(request, ep1!.id)).linePosition).toBeNull();

    // ---- 5. `tabA` opens `ep_2` while it can only wait: `Waiting`, 1st in line, and no action
    //         that would run it.
    await openEpisode(tabA, ep2!.id, ep2!.title);
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Waiting');
    await expect(linePositionBadge(tabA)).toHaveText('Waiting · 1st in line');
    await expect(produceButton(tabA)).toHaveCount(0);
    await expect(tabA.getByRole('button', { name: 'Approve' })).toHaveCount(0);

    // ---- 6. `tabB` raises the cap to 2 on /settings: pending toast, success toast, and the new
    //         value survives a reload.
    const tabB = await context.newPage();
    await tabB.goto('/settings');
    const cap = tabB.getByLabel('Episodes in production (1–10)');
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
    await tabB.getByRole('button', { name: 'Save' }).click();
    await saveStarted;
    await expect(toastMessage(tabB, 'Saving production settings…')).toBeVisible();
    releaseSave!();
    await expect(toastMessage(tabB, 'Episodes in production set to 2')).toBeVisible();
    await tabB.unroute('**/production/settings');
    expect(await readSettings(request)).toEqual({ episodesInProduction: 2 });

    await tabB.reload();
    await expect(tabB.getByLabel('Episodes in production (1–10)')).toHaveValue('2');

    // ---- 7. `ep_2` is admitted on the server; the episode page the owner left open follows it to
    //         `Producing` by itself, with no Approve or Rework on a running episode.
    await expect
      .poll(async () => (await readEpisode(request, ep2!.id)).status, { timeout: 30_000 })
      .toBe('producing');
    await expect(episodeHeader(tabA).locator('.badge').first()).toHaveText('Producing', {
      timeout: 30_000,
    });
    await expect(linePositionBadge(tabA)).toHaveCount(0);
    await expect(tabA.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await expect(stepCard(tabA, 'investigation').locator('form')).toHaveCount(0);

    await tabB.close();
  } finally {
    await queue.release();
    if (gate) {
      await gate.release().catch(() => undefined);
      await gate.end();
    }
  }
});
