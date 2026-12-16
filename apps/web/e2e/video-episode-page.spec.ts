import type { APIRequestContext } from '@playwright/test';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import { expectNoInnerScrollbars, expectRowRhythm } from './support/oracles.js';
import { holdPlanQueue } from './support/queue.js';
import { seedEpisodeComposition, seedVideoProfile } from './support/video-profiles.js';
import {
  apiUrl,
  cancelButton,
  draftLink,
  editFieldsModal,
  openEpisode,
  outputCard,
  patchEpisode,
  previewSection,
  produceButton,
  produceEpisode,
  readEpisode,
  reworkStepButton,
  reworkStepModal,
  seedApprovedSeries,
  seedCuts,
  seedOutput,
  seedRun,
  seedStepStates,
  statusBadge,
  stepCard,
  storedEvents,
  toastMessage,
  toastPattern,
  type OutputTypeView,
} from './support/video.js';

/**
 * The episode page journeys the unit and story layers cannot close on their own
 * (`specs/changes/video/specs/video-ui/spec.md` web-e2e layers): the real API, worker queue and
 * database behind the profile header, the read-only episode fields and their editor, the three load
 * states, the global pending lock, partial approval, row rhythm at every width, `Download draft`,
 * and dirty-close confirmation.
 *
 * A journey that must see the server's intermediate `waiting` state holds the agent queue only for
 * the few assertions that read it, and always releases it in a `finally`.
 */

test.describe.configure({ mode: 'serial' });

/** One id segment per test run, so a repeated run (`--repeat-each`) never reuses a row id. */
let RUN = '';
test.beforeEach(() => {
  RUN = crypto.randomUUID().slice(0, 8);
  started = [];
});

const refused = (code: string, status: number, message: string): string =>
  JSON.stringify({ defined: false, code, status, message });

/** True for the browser's own API read of `/episodes/{id}` (never the page navigation). */
function isEpisodeRead(episodeId: string) {
  return (url: URL) => url.pathname.endsWith(`/episodes/${episodeId}`);
}

function typeOf(types: OutputTypeView[], kind: string): OutputTypeView {
  const found = types.find((type) => type.kind === kind);
  if (!found) throw new Error(`Expected a ${kind} output type`);
  return found;
}

/**
 * Episodes this file set in motion: every test cancels them once it is done, so a seeded
 * `producing` row never keeps a slot of the shared `episodesInProduction` cap from later journeys.
 */
let started: string[] = [];
test.afterEach(async ({ request }) => {
  for (const episodeId of started) {
    await request.post(`${apiUrl()}/episodes/${episodeId}/cancel`, { data: {} }).catch(() => null);
  }
  started = [];
});

async function setEpisodeFieldValues(
  request: APIRequestContext,
  channelId: string,
  episodeId: string,
  values: Record<string, string | string[] | null>,
): Promise<void> {
  const res = await request.put(
    `${apiUrl()}/channels/${channelId}/field-values/episode/${episodeId}`,
    { data: { values } },
  );
  expect(res.ok(), `PUT field values: ${res.status()} ${await res.text()}`).toBe(true);
}

test('[REQ-video-001.S1] [REQ-video-ui-003.S1] Produce on a planned and a cancelled episode queues each as Waiting with every step initialized, under a profile header with one clamped h1 and lifecycle gating', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedApprovedSeries(request, {
    name: 'Produce From Page',
    title: 'Lease Footnotes',
    episodeCount: 2,
    prefix: `zz_c_vep_${RUN}_produce`,
  });
  const [planned, cancelled] = seeded.episodes as [
    (typeof seeded.episodes)[number],
    (typeof seeded.episodes)[number],
  ];
  started.push(planned.id, cancelled.id);
  const olderRequest = new Date(Date.now() - 86_400_000).toISOString();
  await patchEpisode(cancelled.id, { status: 'cancelled', requestedAt: olderRequest });

  await openEpisode(page, planned.id, planned.title);
  const heading = page.getByRole('heading', { level: 1, name: planned.title });
  await expect(heading).toHaveAttribute('title', planned.title);
  await expect(heading).toHaveAttribute('data-line-clamp', '2');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(statusBadge(page)).toHaveText('Planned');
  await expect(page.getByText(`Episode #${planned.order}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: seeded.seriesTitle, exact: true })).toHaveAttribute(
    'href',
    `/channels/${seeded.channel.id}/series/${seeded.seriesId}`,
  );
  await expect(produceButton(page)).toHaveAttribute('data-variant', 'filled');
  await expect(cancelButton(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0);

  for (const episode of [planned, cancelled]) {
    if (episode !== planned) {
      await openEpisode(page, episode.id, episode.title);
      await expect(statusBadge(page)).toHaveText('Cancelled');
    }
    const hold = await holdPlanQueue();
    try {
      await produceButton(page).click();
      await expect(toastMessage(page, 'Episode queued')).toBeVisible();
      await expect(statusBadge(page)).toHaveText(/^Waiting · \d+(st|nd|rd|th) in line$/);
      await expect(produceButton(page)).toHaveCount(0);
      await expect(cancelButton(page)).toHaveAttribute('data-variant', 'default');

      const stored = await readEpisode(request, episode.id);
      expect(stored.status).toBe('waiting');
      expect(stored.activeRunId).toEqual(expect.any(String));
      expect(stored.steps.map((step) => [step.step, step.state])).toEqual([
        ['investigation', 'waiting'],
        ['script', 'waiting'],
        ['material', 'waiting'],
        ['assembly', 'waiting'],
      ]);
      expect(stored.topic.seriesPlanStatus).toBe('approved');
    } finally {
      await hold.release();
    }
  }
});

test('[REQ-video-ui-003.S3] [REQ-video-ui-008.S3] episode fields read-only in the header open Edit fields on the row, and a dirty Edit fields or Rework step confirms in place and returns focus to its trigger', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const seed = await seedVideoProfile(request, 'nominal', { namePrefix: `zz_c_vep_${RUN}_fields` });
  started.push(...seed.series.episodes.map((episode) => episode.id));
  await setEpisodeFieldValues(request, seed.channelId, seed.episodeId, {
    hook_angle: ['Debt clock'],
  });
  const title = seed.series.episodes.find((item) => item.id === seed.episodeId)!.title;
  await openEpisode(page, seed.episodeId, title);

  const items = page.getByTestId(TID.profileFieldItem);
  await expect(items.filter({ hasText: 'Hook Angle' })).toContainText('Debt clock');
  const tickers = items.filter({ hasText: 'Key Tickers' });
  await expect(tickers).toContainText('Not set');
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);

  const info = page.getByRole(UI.profileFieldInfoButton('Hook Angle').role, {
    name: UI.profileFieldInfoButton('Hook Angle').name,
  });
  await info.hover();
  await expect(page.getByText('Opening hook framing.')).toHaveCount(0);
  await info.click();
  await expect(page.getByText('Opening hook framing.')).toBeVisible();
  await page.keyboard.press('Escape');

  // Edit fields: opened from the row's `Add value`, focused on that row.
  const addTickers = page.getByRole(UI.addFieldValueButton('Key Tickers').role, {
    name: UI.addFieldValueButton('Key Tickers').name,
  });
  await addTickers.click();
  const fieldsModal = editFieldsModal(page);
  await expect(fieldsModal).toBeVisible();
  const tickersInput = fieldsModal.getByRole(UI.attributeValueInput('Key Tickers').role, {
    name: UI.attributeValueInput('Key Tickers').name,
  });
  await expect(tickersInput).toBeFocused();
  await tickersInput.fill('NVDA');
  await page.keyboard.press('Escape');
  await fieldsModal
    .getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name })
    .click();
  await expect(tickersInput).toHaveValue('NVDA');
  await tickersInput.focus();
  await page.keyboard.press('Escape');
  await fieldsModal
    .getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name })
    .click();
  await expect(fieldsModal).toBeHidden();
  await expect(addTickers).toBeFocused();
  await expect(tickers).toContainText('Not set');

  // Rework step: the same confirmation, focus back on `Rework Script`.
  const reworkScript = reworkStepButton(page, 'Script');
  await reworkScript.click();
  const reworkModal = reworkStepModal(page);
  const notes = reworkModal.getByRole(UI.reworkNotesInput.role, { name: UI.reworkNotesInput.name });
  await notes.fill('Tighten the hook');
  await page.keyboard.press('Escape');
  await reworkModal
    .getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name })
    .click();
  await expect(notes).toHaveValue('Tighten the hook');
  await notes.focus();
  await page.keyboard.press('Escape');
  await reworkModal
    .getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name })
    .click();
  await expect(reworkModal).toBeHidden();
  await expect(reworkScript).toBeFocused();
  expect((await readEpisode(request, seed.episodeId)).status).toBe('held');
});

test('[REQ-video-ui-003.S4] loading, missing, and load-error states are distinct and reachable by keyboard', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedApprovedSeries(request, {
    name: 'Load States',
    title: 'Slow Filing',
    episodeCount: 1,
    prefix: `zz_c_vep_${RUN}_load`,
  });
  const episode = seeded.episodes[0]!;

  // Loading: the first read is held until the skeleton has been seen.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(isEpisodeRead(episode.id), async (route) => {
    if (!['fetch', 'xhr'].includes(route.request().resourceType())) return route.fallback();
    await gate;
    await route.continue();
  });
  await page.goto(`/episodes/${episode.id}`);
  await expect(page.getByTestId(TID.episodeDetailLoading)).toBeVisible();
  release();
  await expect(page.getByRole('heading', { level: 1, name: episode.title })).toBeVisible();
  await expect(page.getByTestId(TID.episodeDetailLoading)).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });

  // Missing: the not-found alert and its recovery link, reached with Tab.
  await page.goto('/episodes/zz_c_vep_missing_episode');
  const missing = page.getByTestId(TID.episodeNotFoundAlert);
  await expect(missing).toBeVisible();
  await expect(missing).toContainText('Episode not found');
  const recovery = missing.getByRole('link');
  for (let presses = 0; presses < 30; presses += 1) {
    if (await recovery.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(recovery).toBeFocused();
  await expect(page.getByTestId(TID.episodeLoadErrorAlert)).toHaveCount(0);

  // Load error: the server's reason, never the not-found copy.
  await page.route(isEpisodeRead(episode.id), async (route) => {
    if (!['fetch', 'xhr'].includes(route.request().resourceType())) return route.fallback();
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: refused('INTERNAL_SERVER_ERROR', 500, 'Database timeout'),
    });
  });
  await page.goto(`/episodes/${episode.id}`);
  const loadError = page.getByTestId(TID.episodeLoadErrorAlert);
  await expect(loadError).toBeVisible({ timeout: 20_000 });
  await expect(loadError).toContainText('Database timeout');
  await expect(page.getByTestId(TID.episodeNotFoundAlert)).toHaveCount(0);
});

test('[REQ-video-ui-004.S4] the pending lock sends one Approve, a CONFLICT re-reads Cancelled with a persistent error, and a confirmed Retry keeps its words when the re-read fails', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedApprovedSeries(request, {
    name: 'Pending Lock',
    title: 'Approve Once',
    episodeCount: 2,
    ownerKinds: ['script'],
    prefix: `zz_c_vep_${RUN}_lock`,
  });
  const [held, failed] = seeded.episodes as [
    (typeof seeded.episodes)[number],
    (typeof seeded.episodes)[number],
  ];
  started.push(held.id, failed.id);
  const script = typeOf(seeded.outputTypes, 'script');
  const heldRun = `run_zz_c_vep_${RUN}_lock_held`;
  await seedRun(heldRun, 'awaiting_approval', `episode-production:${held.id}`, []);
  await seedStepStates(held.id, {
    investigation: 'done',
    script: 'held',
    material: 'waiting',
    assembly: 'waiting',
  });
  await seedOutput(held.id, {
    id: `out_zz_c_vep_${RUN}_lock_script`,
    outputTypeId: script.id,
    step: 'script',
    kind: 'script',
    name: script.name,
    approver: 'owner',
    status: 'proposed',
    content: { text: 'Draft script.' },
  });
  await patchEpisode(held.id, { status: 'held', currentStep: 'script', activeRunId: heldRun });

  await openEpisode(page, held.id, held.title);
  const approve = outputCard(page, 'script', script.name).getByRole(UI.approveOutputButton.role, {
    name: UI.approveOutputButton.name,
  });
  let attempts = 0;
  let releaseApprove!: () => void;
  const approveGate = new Promise<void>((resolve) => {
    releaseApprove = resolve;
  });
  await page.route('**/episodes/*/outputs/*/approve', async (route) => {
    attempts += 1;
    await approveGate;
    // Meanwhile the owner cancelled the episode in another tab.
    await patchEpisode(held.id, { status: 'cancelled', activeRunId: null });
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: refused('CONFLICT', 409, 'Episode is not held for review'),
    });
  });
  await approve.click();
  await expect(approve).toBeDisabled();
  await expect(cancelButton(page)).toBeDisabled();
  await approve.click({ force: true });
  releaseApprove();
  await expect(
    toastPattern(page, /^Could not approve output: .*not held for review/),
  ).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Cancelled');
  expect(attempts).toBe(1);

  // A confirmed Retry whose follow-up read fails keeps its success words and names the failure.
  // The failed run is the one a real produce started (its queued event carries the start input),
  // closed as failed at the script step, the state a worker leaves behind.
  const hold = await holdPlanQueue();
  try {
    const produced = await produceEpisode(request, failed.id);
    const startInput = (await storedEvents(produced.runId))[0]!.payload as {
      startInput: unknown;
    };
    const failedRun = `run_zz_c_vep_${RUN}_lock_failed`;
    await seedRun(failedRun, 'failed', `episode-production:${failed.id}`, [
      { type: 'queued', payload: { startInput: startInput.startInput } },
      { type: 'running' },
      {
        type: 'failed',
        payload: { failedTask: 'episode.script.script', error: 'Model timed out' },
      },
    ]);
    await seedStepStates(failed.id, { investigation: 'done', script: 'failed' });
    await patchEpisode(failed.id, {
      status: 'failed',
      activeRunId: failedRun,
      threadId: produced.runId,
      currentStep: 'script',
      failedTask: 'episode.script.script',
      failedError: 'Model timed out',
      checklistExhausted: false,
    });
    await openEpisode(page, failed.id, failed.title);
    let retried = false;
    await page.route(`**/episodes/${failed.id}/retry`, async (route) => {
      retried = true;
      await route.continue();
    });
    await page.route(isEpisodeRead(failed.id), async (route) => {
      if (!retried || !['fetch', 'xhr'].includes(route.request().resourceType())) {
        return route.fallback();
      }
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: refused('INTERNAL_SERVER_ERROR', 500, 'Network down'),
      });
    });
    await page.getByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }).click();
    await expect(
      toastMessage(page, 'Episode retrying, but refresh failed: Network down'),
    ).toBeVisible();
    expect((await readEpisode(request, failed.id)).status).toBe('waiting');
  } finally {
    await hold.release();
  }
});

test('[REQ-video-ui-005.S2] [REQ-video-ui-005.S3] a partial approval keeps the hold, the last one releases it, producing hides Approve and Rework, and output rows keep their rhythm at every width', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const seeded = await seedApprovedSeries(request, {
    name: 'Partial Approval',
    title: 'Two Owners',
    episodeCount: 2,
    ownerKinds: ['script', 'voice-over'],
    prefix: `zz_c_vep_${RUN}_partial`,
  });
  const [held, producing] = seeded.episodes as [
    (typeof seeded.episodes)[number],
    (typeof seeded.episodes)[number],
  ];
  started.push(held.id, producing.id);
  const script = typeOf(seeded.outputTypes, 'script');
  const voice = typeOf(seeded.outputTypes, 'voice-over');
  const heldRun = `run_zz_c_vep_${RUN}_partial_held`;
  await seedRun(heldRun, 'awaiting_approval', `episode-production:${held.id}`, []);
  await seedStepStates(held.id, {
    investigation: 'done',
    script: 'held',
    material: 'waiting',
    assembly: 'waiting',
  });
  for (const type of [script, voice]) {
    await seedOutput(held.id, {
      id: `out_zz_c_vep_${RUN}_partial_${type.kind}`,
      outputTypeId: type.id,
      step: 'script',
      kind: type.kind,
      name: type.name,
      approver: 'owner',
      status: 'proposed',
      content: { text: `${type.name} draft.` },
      checklist: ['Every figure cites a filing.'],
    });
  }
  await patchEpisode(held.id, { status: 'held', currentStep: 'script', activeRunId: heldRun });

  await openEpisode(page, held.id, held.title);
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  const approveOf = (name: string) =>
    outputCard(page, 'script', name).getByRole(UI.approveOutputButton.role, {
      name: UI.approveOutputButton.name,
    });

  // Row rhythm at every width, at rest and with an output expanded.
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 375, height: 667 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const rows = stepCard(page, 'script').getByTestId(TID.episodeOutputRow);
    await expectRowRhythm(rows, { label: `${viewport.width}px :: script outputs` });
    await expectNoInnerScrollbars(page, `${viewport.width}px :: steps at rest`);
    const toggle = outputCard(page, 'script', script.name).getByTestId(TID.rowToggle);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expectNoInnerScrollbars(page, `${viewport.width}px :: script output expanded`);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await approveOf(script.name).click();
  await expect(toastMessage(page, 'Output approved')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  await expect(approveOf(script.name)).toHaveCount(0);

  const hold = await holdPlanQueue();
  try {
    await approveOf(voice.name).click();
    await expect(statusBadge(page)).toHaveText(/^Waiting · \d+(st|nd|rd|th) in line$/);
    expect((await readEpisode(request, held.id)).status).toBe('waiting');
  } finally {
    await hold.release();
  }

  // A producing episode offers neither Approve nor Rework.
  const prodRun = `run_zz_c_vep_${RUN}_partial_prod`;
  await seedRun(prodRun, 'running', `episode-production:${producing.id}`, []);
  await seedStepStates(producing.id, {
    investigation: 'done',
    script: 'running',
    material: 'waiting',
    assembly: 'waiting',
  });
  await seedOutput(producing.id, {
    id: `out_zz_c_vep_${RUN}_partial_prod_script`,
    outputTypeId: script.id,
    step: 'script',
    kind: 'script',
    name: script.name,
    approver: 'owner',
    status: 'proposed',
    content: { text: 'Draft.' },
  });
  await patchEpisode(producing.id, {
    status: 'producing',
    currentStep: 'script',
    activeRunId: prodRun,
  });
  await openEpisode(page, producing.id, producing.title);
  await expect(statusBadge(page)).toHaveText('Producing');
  await expect(
    page.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Rework / })).toHaveCount(0);
});

test('[REQ-video-ui-007.S2] Download draft appears for a proposed or approved Video and hides when it is outdated or the composition is null', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const seeded = await seedApprovedSeries(request, {
    name: 'Draft Link',
    title: 'Draft States',
    episodeCount: 1,
    ownerKinds: ['video'],
    prefix: `zz_c_vep_${RUN}_draft`,
  });
  const episode = seeded.episodes[0]!;
  const video = typeOf(seeded.outputTypes, 'video');
  await patchEpisode(episode.id, { status: 'done' });
  const draftPath = `/media/episodes/${episode.id}/draft.mp4`;
  const draftLinkName = UI.downloadDraftLink('2.2').name;

  // Null composition: no preview, no draft.
  await openEpisode(page, episode.id, episode.title);
  await expect(previewSection(page)).toHaveCount(0);
  await expect(draftLink(page)).toHaveCount(0);

  await seedCuts(episode.id, [
    {
      id: `cut_zz_c_vep_${RUN}_draft_1`,
      chapterOrder: 1,
      order: 1,
      startSec: 0,
      endSec: 2.2,
      narration: 'One figure.',
      status: 'composed',
    },
  ]);
  await seedEpisodeComposition(episode.id, seeded.outputTypes, [
    { id: `cut_zz_c_vep_${RUN}_draft_1`, startSec: 0, endSec: 2.2 },
  ]);
  for (const status of ['proposed', 'approved', 'outdated'] as const) {
    await seedOutput(episode.id, {
      id: `out_zz_c_vep_${RUN}_draft_video`,
      outputTypeId: video.id,
      step: 'assembly',
      kind: 'video',
      name: video.name,
      approver: 'owner',
      status,
      content: {
        draft: { path: draftPath, durationSec: 2.2, renderedAt: new Date().toISOString() },
      },
    });
    await openEpisode(page, episode.id, episode.title);
    await expect(previewSection(page)).toBeVisible();
    if (status === 'outdated') {
      await expect(draftLink(page)).toHaveCount(0);
    } else {
      const link = page.getByRole('link', { name: draftLinkName, exact: true });
      await expect(link).toHaveAttribute('href', draftPath);
    }
  }
});
