import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';
import {
  activityZone,
  cancelButton,
  deleteOutputs,
  draftLink,
  dropLiveStream,
  failureBanner,
  liveBanner,
  openEpisode,
  outputCard,
  patchEpisode,
  produceButton,
  readEpisode,
  recordEpisodeEventRequests,
  runStatus,
  seedApprovedSeries,
  seedRun,
  seedStepStates,
  seriesPlanStep,
  statusBadge,
  stepCard,
  storedEvents,
  toastMessage,
} from './support/video.js';

/**
 * Journey 2 (`specs/changes/video/test-list.md` TL-V017): live-update journey across SSE
 * reconnect, `Waiting for review` scoped approvals, partial vs last approval, `Done` + `Download draft`,
 * and transient task failure `Retry`.
 */
test('[REQ-video-005.S1] [REQ-video-006.S1] [REQ-video-007.S1] [REQ-video-017.S2] [REQ-video-018.S1] [REQ-video-018.S6] [REQ-video-018.S8] [REQ-video-ui-004.S2] [REQ-video-ui-005.S1] an owner-reviewed episode streams its steps over SSE, reconnects after a dropped stream, and is approved gate by gate to Done', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Live Video',
    title: 'Live Gates',
    episodeCount: 1,
    ownerKinds: ['fact-sheet', 'script', 'voice-over', 'video'],
    prefix: 'zz_c_j2a',
  });
  const episode = seeded.episodes[0]!;
  const streamRequests = recordEpisodeEventRequests(page);

  await openEpisode(page, episode.id, episode.title);
  await expect(statusBadge(page)).toHaveText('Planned');
  await expect(activityZone(page)).toHaveCount(0);

  // ---- 1. Produce from the page. While live, no Approve and no Rework buttons exist.
  await produceButton(page).click();
  await expect(toastMessage(page, 'Episode queued')).toBeVisible();

  // ---- 2. Live production Timeline streams canonical task names without unrequested counts.
  await expect(liveBanner(page)).toBeVisible();
  await expect
    .poll(async () => liveBanner(page).textContent(), { timeout: 60_000 })
    .toContain('episode.');
  await expect(liveBanner(page).getByTestId(TID.episodeActivityStep).first()).toBeVisible();
  await expect(liveBanner(page)).not.toContainText(/\d+\s+step\s+events?\s+received/i);
  await expect(
    page.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Rework / })).toHaveCount(0);

  // ---- 3. Drop the stream once and let the page reconnect with `afterSeq`.
  await dropLiveStream(page);
  await expect
    .poll(() => streamRequests.filter((path) => path.includes('afterSeq')).length, {
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  const reconnect = streamRequests.find((path) => path.includes('afterSeq'))!;
  const seenSeq = Number.parseInt(/afterSeq=(\d+)/u.exec(reconnect)![1]!, 10);
  expect(seenSeq).toBeGreaterThan(0);

  // ---- 4. `investigation` holds: `Waiting for review`, scoped `Research` checklist on expand,
  //         and `Skipped` `Clippings` with zero Approve buttons.
  await expect(statusBadge(page)).toHaveText('Waiting for review', { timeout: 120_000 });
  await expect(stepCard(page, 'investigation')).toContainText('Waiting for review');
  const research = outputCard(page, 'investigation', 'Research');
  await expect(research.getByText('Proposed', { exact: true })).toBeVisible();
  await research.getByTestId(TID.rowToggle).click();
  await expect(research).toContainText(/Facts|source|filing/i);
  await expect(
    research.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toBeEnabled();
  const clippings = outputCard(page, 'investigation', 'Clippings');
  await expect(clippings.getByText('Skipped', { exact: true })).toBeVisible();
  await expect(
    clippings.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toHaveCount(0);
  await expect(seriesPlanStep(page)).toContainText('Approved');
  await expect(seriesPlanStep(page)).not.toContainText('Read-only: the approved series plan.');

  // ---- 5. Approve `Research` -> advances into `script` hold.
  await research
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(toastMessage(page, 'Output approved')).toBeVisible();
  await expect(stepCard(page, 'script')).toContainText('Waiting for review', { timeout: 120_000 });
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  const scriptOutput = outputCard(page, 'script', 'Script');
  const voiceOver = outputCard(page, 'script', 'Voice-over');
  await expect(scriptOutput.getByText('Proposed', { exact: true })).toBeVisible();
  await expect(voiceOver.getByText('Proposed', { exact: true })).toBeVisible();
  await expect(
    outputCard(page, 'script', 'Shot list').getByText('Approved', { exact: true }),
  ).toBeVisible();

  // ---- 6. Partial approval keeps the hold.
  const heldRun = (await readEpisode(request, episode.id)).activeRunId!;
  await scriptOutput
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(scriptOutput.getByText('Approved', { exact: true })).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  await expect(
    voiceOver.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toBeEnabled();
  expect((await readEpisode(request, episode.id)).status).toBe('held');
  expect(await runStatus(heldRun)).toBe('awaiting_approval');

  // ---- 7. Last owner output releases the gate into `material` and `assembly` (`Video` hold).
  await voiceOver
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  await expect(outputCard(page, 'assembly', 'Video').getByText('Proposed', { exact: true })).toBeVisible({
    timeout: 150_000,
  });
  await expect(
    outputCard(page, 'script', 'Voice-over').getByText('Approved', { exact: true }),
  ).toBeVisible();
  await expect(
    outputCard(page, 'material', 'Moves').getByText('Approved', { exact: true }),
  ).toBeVisible();

  // ---- 8. Approve `Video` -> finishes to Done with Download draft.
  await outputCard(page, 'assembly', 'Video')
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Done', { timeout: 150_000 });
  await expect(draftLink(page)).toHaveAttribute('href', `/media/episodes/${episode.id}/draft.mp4`);
  await expect(
    page.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toHaveCount(0);
  await expect(cancelButton(page)).toHaveCount(0);

  const finished = await readEpisode(request, episode.id);
  expect(finished.status).toBe('done');
  expect(finished.steps.find((step) => step.step === 'assembly')!.state).toBe('done');
  const video = finished.steps.flatMap((step) => step.outputs).find((out) => out.kind === 'video')!;
  expect(video.status).toBe('approved');
  expect(video.approvedBy).toBe('owner');
  expect(await runStatus(finished.activeRunId!)).toBe('completed');

  const tasks = (await storedEvents(finished.activeRunId!))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
  expect(tasks).toEqual([
    'episode.investigation.fact-sheet',
    'episode.investigation.clippings',
    'episode.script.script',
    'episode.script.voice-over',
    'episode.script.shot-list',
    'episode.script.document',
    'episode.material.moves',
    'episode.material.cut-renders',
    'episode.assembly.video',
    'episode.assembly.package',
    'episode.assembly.thumbnail',
    'episode.assembly.thumbnail',
    'episode.assembly.shorts',
  ]);
  const seenSeqs = streamRequests
    .filter((path) => path.includes('afterSeq'))
    .map((path) => Number.parseInt(/afterSeq=(\d+)/u.exec(path)![1]!, 10));
  expect(seenSeqs.length).toBeGreaterThanOrEqual(2);
  for (let index = 1; index < seenSeqs.length; index += 1) {
    expect(seenSeqs[index]!).toBeGreaterThanOrEqual(seenSeqs[index - 1]!);
  }
  expect(streamRequests[0]).toBe(`/episodes/${episode.id}/events`);
});

test('[REQ-video-008.S1] [REQ-video-018.S2] [REQ-video-ui-004.S3] the owner retries a transient voice-over failure, which names its task in Code and re-runs only that task', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Retry Video',
    title: 'Retry Gates',
    episodeCount: 1,
    ownerKinds: ['fact-sheet', 'script', 'voice-over', 'video'],
    prefix: 'zz_c_j2b',
  });
  const episode = seeded.episodes[0]!;

  await openEpisode(page, episode.id, episode.title);
  await produceButton(page).click();
  await expect(toastMessage(page, 'Episode queued')).toBeVisible();

  await expect(statusBadge(page)).toHaveText('Waiting for review', { timeout: 120_000 });
  await outputCard(page, 'investigation', 'Research')
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  await expect(stepCard(page, 'script')).toContainText('Waiting for review', { timeout: 120_000 });

  const atGate = await readEpisode(request, episode.id);
  const threadId = atGate.activeRunId!;
  const scriptAtGate = atGate.steps.find((step) => step.step === 'script')!;
  expect(scriptAtGate.outputs.map((out) => `${out.name}:${out.status}`).sort()).toEqual(
    ['Disclaimer:approved', 'Script:proposed', 'Shot list:approved', 'Voice-over:proposed'].sort(),
  );

  await deleteOutputs(episode.id, ['shot-list', 'document']);
  await seedStepStates(episode.id, { investigation: 'done', script: 'failed' });
  const startInput = (await storedEvents(threadId))[0]!.payload as { startInput: unknown };
  const failedRun = `run_${episode.id}_tts_failure`;
  await seedRun(failedRun, 'failed', `episode-production:${episode.id}`, [
    { type: 'queued', payload: { startInput: startInput.startInput } },
    { type: 'running' },
    { type: 'step', payload: { node: 'episode.script.script' } },
    { type: 'step', payload: { node: 'episode.script.voice-over' } },
    {
      type: 'failed',
      payload: { failedTask: 'episode.script.voice-over', error: 'TTS transient timeout' },
    },
  ]);
  await patchEpisode(episode.id, {
    status: 'failed',
    activeRunId: failedRun,
    threadId,
    currentStep: 'script',
    failedTask: 'episode.script.voice-over',
    failedError: 'TTS transient timeout',
    checklistExhausted: false,
    retryCount: 0,
  });

  await page.reload();
  await expect(statusBadge(page)).toHaveText('Failed');
  await expect(failureBanner(page)).toBeVisible();
  await expect(failureBanner(page).getByTestId(TID.episodeFailedTaskCode)).toHaveText(
    'episode.script.voice-over',
  );
  await expect(failureBanner(page)).toContainText('TTS transient timeout');
  const retryBtn = failureBanner(page).getByRole(UI.episodeRetryButton.role, {
    name: UI.episodeRetryButton.name,
  });
  await expect(retryBtn).toBeEnabled();
  await expect(
    page.getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
  ).toHaveCount(0);

  await retryBtn.click();
  await expect(toastMessage(page, 'Retrying episode…')).toBeVisible();
  await expect(toastMessage(page, 'Episode retrying')).toBeVisible();
  await expect(statusBadge(page)).not.toHaveText('Failed');

  await expect(statusBadge(page)).toHaveText('Waiting for review', { timeout: 180_000 });
  await expect(stepCard(page, 'script')).toContainText('Waiting for review');
  await expect(
    outputCard(page, 'script', 'Script').getByText('Proposed', { exact: true }),
  ).toBeVisible();
  await expect(
    outputCard(page, 'script', 'Voice-over').getByText('Proposed', { exact: true }),
  ).toBeVisible();

  const retried = await readEpisode(request, episode.id);
  const retryRun = retried.activeRunId!;
  expect(retryRun).not.toBe(threadId);
  expect(retryRun).not.toBe(failedRun);
  const tasks = (await storedEvents(retryRun))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
  expect(tasks).toContain('episode.script.voice-over');
  expect(tasks).not.toContain('episode.script.script');
  expect(tasks).not.toContain('episode.investigation.fact-sheet');

  await outputCard(page, 'script', 'Script')
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Waiting for review');
  await outputCard(page, 'script', 'Voice-over')
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(
    outputCard(page, 'assembly', 'Video').getByText('Proposed', { exact: true }),
  ).toBeVisible({ timeout: 150_000 });
  await outputCard(page, 'assembly', 'Video')
    .getByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name })
    .click();
  await expect(statusBadge(page)).toHaveText('Done', { timeout: 150_000 });
  await expect(draftLink(page)).toHaveAttribute('href', `/media/episodes/${episode.id}/draft.mp4`);
  expect(await runStatus(retryRun)).toBe('completed');
});
