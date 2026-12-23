import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { holdPlanQueue } from './support/queue.js';
import {
  apiUrl,
  holdRunRow,
  openEpisode,
  produceEpisode,
  readEpisode,
  readSettings,
  seedApprovedSeries,
  setCap,
  toastMessage,
} from './support/video.js';
import type { RunGate } from './support/video.js';

let originalCap: number;
let startedEpisodes: string[] = [];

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

/**
 * The owner's cap on `/settings` (REQ-video-002 M4, N1, N3): with one slot taken by `ep_1`, raising
 * the cap to 2 admits the waiting `ep_2` with no other action, and an out-of-range cap (0 or 11) is
 * refused on the page, never reaches the server, and leaves the stored cap at 2.
 *
 * `ep_1` keeps its production slot because its run row is held (no sleep decides the window), so
 * `ep_2` really waits behind it until the real `episode:admit` job runs on the raised cap.
 */
const UNCHANGED_ROUNDS = {
  seriesPlanReviewRounds: 3,
  playbookMoveReviewRounds: 3,
  episodeReviewRounds: 3,
};

test('[REQ-video-002.S3] raising the cap on /settings admits the waiting episode, and an out-of-range cap is refused with the stored cap unchanged', async ({
  context,
  page,
  request,
}) => {
  test.setTimeout(120_000);

  await setCap(request, 1);
  // Fresh ids per run, so repeats never meet an episode an earlier run left behind.
  const seeded = await seedApprovedSeries(request, {
    name: 'Settings Cap',
    title: 'Settings Cap',
    episodeCount: 2,
    ownerKinds: [],
    prefix: `zz_c_settings_cap_${Date.now().toString(36)}`,
  });
  const [ep1, ep2] = seeded.episodes;
  startedEpisodes.push(ep1!.id, ep2!.id);

  const queue = await holdPlanQueue();
  let gate: RunGate | null = null;
  try {
    // ---- Given: cap 1, `ep_1` producing (its run row held), `ep_2` waiting behind it.
    const { runId } = await produceEpisode(request, ep1!.id);
    gate = await holdRunRow(runId);
    await queue.release();
    await expect
      .poll(async () => (await readEpisode(request, ep1!.id)).status, { timeout: 30_000 })
      .toBe('producing');
    await produceEpisode(request, ep2!.id);
    expect((await readEpisode(request, ep2!.id)).status).toBe('waiting');

    // The owner watches `ep_2` on its own page while it waits.
    await openEpisode(page, ep2!.id, ep2!.title);
    await expect(page.getByTestId(TID.entityStatusBadge)).toHaveText('Waiting · 1st in line');

    // ---- When: the owner raises the cap to 2 on /settings in another tab.
    const settings = await context.newPage();
    const puts: number[] = [];
    settings.on('request', (req) => {
      if (req.method() === 'PUT' && req.url().endsWith('/production/settings')) puts.push(1);
    });
    await settings.goto('/settings');
    const cap = settings.getByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    const save = settings.getByRole(UI.saveSettingsButton.role, {
      name: UI.saveSettingsButton.name,
      exact: true,
    });
    await expect(cap).toHaveValue('1');
    await cap.fill('2');
    await save.click();
    await expect(toastMessage(settings, 'Episodes in production set to 2')).toBeVisible();
    expect(await readSettings(request)).toEqual({ episodesInProduction: 2, ...UNCHANGED_ROUNDS });
    expect(puts).toHaveLength(1);

    // ---- Then: `ep_2` is admitted on the server with no other action, and the open episode page
    //      follows it to `Producing` without a reload.
    await expect
      .poll(async () => (await readEpisode(request, ep2!.id)).status, { timeout: 30_000 })
      .toBe('producing');
    await expect(page.getByTestId(TID.entityStatusBadge)).toHaveText('Producing', {
      timeout: 30_000,
    });

    // ---- When: the owner tries 0, then 11. Then: each is refused on the field, no save request
    //      leaves the page, no success toast appears, and the stored cap stays 2.
    for (const value of ['0', '11']) {
      await cap.fill(value);
      await save.click();
      await expect(cap).toHaveAccessibleDescription(
        'Enter a whole number from 1 to 10 Episodes made at the same time',
      );
      await expect(cap).toHaveAttribute('aria-invalid', 'true');
      await expect(toastMessage(settings, `Episodes in production set to ${value}`)).toHaveCount(0);
      expect(puts).toHaveLength(1);
      expect(await readSettings(request)).toEqual({ episodesInProduction: 2, ...UNCHANGED_ROUNDS });
    }

    // A reload shows the stored cap, not the refused draft.
    await settings.reload();
    await expect(
      settings.getByRole(UI.episodesInProductionInput.role, {
        name: UI.episodesInProductionInput.name,
      }),
    ).toHaveValue('2');
    await settings.close();
  } finally {
    await queue.release();
    if (gate) {
      await gate.release().catch(() => undefined);
      await gate.end();
    }
  }
});
