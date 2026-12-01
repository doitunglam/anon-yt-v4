import { expect, test } from './support/fixtures.js';
import {
  draftLink,
  dropLiveStream,
  episodeHeader,
  failureBanner,
  liveBanner,
  openEpisode,
  outputCard,
  deleteOutputs,
  patchEpisode,
  readEpisode,
  recordEpisodeEventRequests,
  seedApprovedSeries,
  seedRun,
  seedStepStates,
  stepCard,
  storedEvents,
  toastMessage,
} from './support/video.js';

/**
 * Journey 2 (specs/changes/video/test-plan.md §2): the live-update journey. The owner produces an
 * episode in the browser and watches the real worker's steps over SSE; the stream is dropped once
 * and the page reconnects from the last seq it saw; the `investigation` gate holds, the owner
 * approves its output so the run resumes into `script` and holds again, partial approval keeps the
 * hold, the last approval releases it into `material` and `assembly`, and approving `Video` finishes
 * the episode with a draft download and no upload.
 *
 * Every state transition, event and checkpoint is the real worker's against Postgres. The journey
 * only controls when the stream drops, which is after the first `step` event has rendered.
 */
test('[REQ-video-005.S1] [REQ-video-006.S1] [REQ-video-007.S1] [REQ-video-017.S2] [REQ-video-018.S1] [REQ-video-018.S6] [REQ-video-018.S8] an owner-reviewed episode streams its steps over SSE, reconnects after a dropped stream, and is approved gate by gate to Done', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);

  const seeded = await seedApprovedSeries(request, {
    name: 'Live Video',
    title: 'Live Gates',
    episodeCount: 1,
    // `investigation`, `script` and `assembly` each hold for the owner; `material` runs on its own.
    ownerKinds: ['fact-sheet', 'script', 'voice-over', 'video'],
    prefix: 'zz_c_j2a',
  });
  const episode = seeded.episodes[0]!;
  const streamRequests = recordEpisodeEventRequests(page);

  await openEpisode(page, episode.id, episode.title);
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Planned');

  // ---- 1. Produce from the page. While the run is live the page neither offers Approve nor a
  //         Rework form, whatever the outputs' own state is (REQ-video-018 N1).
  await page.getByRole('button', { name: 'Produce' }).click();
  await expect(toastMessage(page, 'Episode queued')).toBeVisible();

  // ---- 2. The live banner streams the worker's real step events.
  await expect(liveBanner(page)).toBeVisible();
  await expect
    .poll(async () => liveBanner(page).textContent(), { timeout: 60_000 })
    .toContain('episode.');
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(stepCard(page, 'investigation').locator('form')).toHaveCount(0);

  // ---- 3. Drop the stream once and let the page reconnect by itself, from the seq it had seen.
  await dropLiveStream(page);
  await expect
    .poll(() => streamRequests.filter((path) => path.includes('afterSeq')).length, {
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  const reconnect = streamRequests.find((path) => path.includes('afterSeq'))!;
  const seenSeq = Number.parseInt(/afterSeq=(\d+)/u.exec(reconnect)![1]!, 10);
  expect(seenSeq).toBeGreaterThan(0);

  // ---- 4. `investigation` holds: step 2 waits for review, `Research` is proposed with its own
  //         checklist and an Approve, `Clippings` is skipped and offers no Approve.
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review', {
    timeout: 120_000,
  });
  await expect(stepCard(page, 'investigation').locator('.badge').first()).toHaveText(
    'Waiting for review',
  );
  const research = outputCard(page, 'investigation', 'Research');
  await expect(research.locator('.badge')).toHaveText('Proposed');
  await expect(research.locator('ul li').first()).toBeVisible();
  await expect(research.getByRole('button', { name: 'Approve' })).toBeEnabled();
  const clippings = outputCard(page, 'investigation', 'Clippings');
  await expect(clippings.locator('.badge')).toHaveText('Skipped');
  await expect(clippings.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  // The step-1 card is the read-only approved series plan.
  await expect(
    page.locator('section[aria-labelledby="steps-heading"] ol > li').first(),
  ).toContainText('Read-only: the approved series plan.');

  // ---- 5. Approve `Research`: the gate releases, the run is admitted again and streams into
  //         `script`, which holds with both of its owner outputs proposed.
  await research.getByRole('button', { name: 'Approve' }).click();
  await expect(toastMessage(page, 'Output approved')).toBeVisible();
  await expect(stepCard(page, 'script').locator('.badge').first()).toHaveText(
    'Waiting for review',
    { timeout: 120_000 },
  );
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review');
  const scriptOutput = outputCard(page, 'script', 'Script');
  const voiceOver = outputCard(page, 'script', 'Voice-over');
  await expect(scriptOutput.locator('.badge')).toHaveText('Proposed');
  await expect(voiceOver.locator('.badge')).toHaveText('Proposed');
  // The agent-approved outputs of the same step are approved, not proposed.
  await expect(outputCard(page, 'script', 'Shot list').locator('.badge')).toHaveText('Approved');

  // ---- 6. Partial approval keeps the hold: approving `Script` alone leaves the episode held and
  //         the run paused, and `Voice-over` still offers its own Approve.
  const heldRun = (await readEpisode(request, episode.id)).activeRunId!;
  await scriptOutput.getByRole('button', { name: 'Approve' }).click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(scriptOutput.locator('.badge')).toHaveText('Approved');
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review');
  await expect(voiceOver.getByRole('button', { name: 'Approve' })).toBeEnabled();
  expect((await readEpisode(request, episode.id)).status).toBe('held');
  expect(await runStatusOf(heldRun)).toBe('awaiting_approval');

  // ---- 7. The last owner output releases the gate: the episode is admitted again and runs
  //         `material` and `assembly` to the `Video` hold.
  await voiceOver.getByRole('button', { name: 'Approve' }).click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review');
  await expect(outputCard(page, 'assembly', 'Video').locator('.badge')).toHaveText('Proposed', {
    timeout: 150_000,
  });
  // The released script step's outputs are all approved; `material` ran on its own and `assembly`
  // holds on its owner `Video` output.
  await expect(outputCard(page, 'script', 'Voice-over').locator('.badge')).toHaveText('Approved');
  await expect(outputCard(page, 'material', 'Moves').locator('.badge')).toHaveText('Approved');

  // ---- 8. Approve `Video`: the episode finishes to Done with a draft download link and no
  //         upload anywhere in the run.
  await outputCard(page, 'assembly', 'Video').getByRole('button', { name: 'Approve' }).click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Done', {
    timeout: 150_000,
  });
  await expect(draftLink(page)).toHaveAttribute('href', `/media/episodes/${episode.id}/draft.mp4`);
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);

  const finished = await readEpisode(request, episode.id);
  expect(finished.status).toBe('done');
  expect(finished.steps.find((step) => step.step === 'assembly')!.state).toBe('done');
  const video = finished.steps.flatMap((step) => step.outputs).find((out) => out.kind === 'video')!;
  expect(video.status).toBe('approved');
  expect(video.approvedBy).toBe('owner');
  expect(await runStatusOf(finished.activeRunId!)).toBe('completed');

  // The run stored exactly the plan's tasks, once each and in step order: the two thumbnails are
  // two distinct outputs of one kind, not a replayed event. A reconnect that had replayed from the
  // start would show a task twice, and one that skipped ahead would leave a planned task missing.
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
  // Every stream the page opened after the first carried the last seq it had seen, so a reconnect
  // continued from what it had already shown instead of replaying the run from the start.
  const seenSeqs = streamRequests
    .filter((path) => path.includes('afterSeq'))
    .map((path) => Number.parseInt(/afterSeq=(\d+)/u.exec(path)![1]!, 10));
  expect(seenSeqs.length).toBeGreaterThanOrEqual(2);
  for (let index = 1; index < seenSeqs.length; index += 1) {
    expect(seenSeqs[index]!).toBeGreaterThanOrEqual(seenSeqs[index - 1]!);
  }
  expect(streamRequests[0]).toBe(`/episodes/${episode.id}/events`);
});

/**
 * Journey 2, part B: the failure banner and Retry. A `script` voice-over that failed transiently
 * shows the exact task and its error with a Retry; the owner's Retry re-enters at that task on the
 * episode's own checkpoint thread (skipping the `script` task it already completed) and the run
 * streams the held `script` step again — with `Script` and `Voice-over` both proposed — and then
 * finishes the episode through `material` and `assembly`.
 *
 * The real run is built first, so its checkpoint thread already contains the state before
 * `episode.script.voice-over`. The failure itself is then seeded as the rows the worker's failure
 * write leaves (a run failed at that task on that thread), because the deterministic `FakeTts`
 * cannot be told to throw once from the environment. Everything after the Retry click is the real
 * worker, on the real thread.
 */
test('[REQ-video-008.S1] [REQ-video-018.S2] the owner retries a transient voice-over failure, which names its task and error and re-runs only that task', async ({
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
  await page.getByRole('button', { name: 'Produce' }).click();
  await expect(toastMessage(page, 'Episode queued')).toBeVisible();

  // ---- 1. Let the real run reach the `investigation` gate and approve it, so the thread really
  //         executes `script` up to the point where its voice-over would run.
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review', {
    timeout: 120_000,
  });
  await outputCard(page, 'investigation', 'Research')
    .getByRole('button', { name: 'Approve' })
    .click();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review');
  await expect(stepCard(page, 'script').locator('.badge').first()).toHaveText(
    'Waiting for review',
    { timeout: 120_000 },
  );

  const atGate = await readEpisode(request, episode.id);
  const threadId = atGate.activeRunId!;
  const scriptAtGate = atGate.steps.find((step) => step.step === 'script')!;
  expect(scriptAtGate.outputs.map((out) => `${out.name}:${out.status}`).sort()).toEqual(
    ['Disclaimer:approved', 'Script:proposed', 'Shot list:approved', 'Voice-over:proposed'].sort(),
  );

  // ---- 2. The rows a real failure at `episode.script.voice-over` leaves: `Script` proposed (it
  //         completed), `Voice-over` never written, and the later kinds of the step (`Shot list`,
  //         `Disclaimer`) never ran at all. The successful run this thread belongs to did reach
  //         them, so the journey removes them to reach the failed attempt's true state instead of
  //         inventing outputs the failure would never have produced.
  await deleteOutputs(episode.id, ['shot-list', 'document']);
  await seedStepStates(episode.id, { investigation: 'done', script: 'failed' });
  const startInput = (await storedEvents(threadId))[0]!.payload as { startInput: unknown };
  const failedRun = 'run_zz_c_j2b_tts_failure';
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

  // ---- 3. The banner names the exact task and its error, offers Retry, and offers no Approve.
  await page.reload();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Failed');
  await expect(failureBanner(page)).toBeVisible();
  await expect(failureBanner(page).locator('strong')).toHaveText('episode.script.voice-over');
  await expect(failureBanner(page)).toContainText('TTS transient timeout');
  await expect(failureBanner(page).getByRole('button', { name: 'Retry' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(failureBanner(page)).not.toContainText(
    'The checklist did not pass after all rounds.',
  );

  // ---- 4. Retry: pending toast at once, then the retry is confirmed and the banner clears.
  await failureBanner(page).getByRole('button', { name: 'Retry' }).click();
  await expect(toastMessage(page, 'Retrying episode…')).toBeVisible();
  await expect(toastMessage(page, 'Episode retrying')).toBeVisible();
  await expect(failureBanner(page)).toHaveCount(0);
  await expect(episodeHeader(page).locator('.badge').first()).not.toHaveText('Failed');

  // ---- 5. The real retry run re-enters at the failed task on the same thread. While it runs the
  //         episode is `Producing` again (its `script` step still carries the previous attempt's
  //         `held` row and proposed outputs, and offers no Approve), and it settles back on the
  //         `script` gate with `Script` and `Voice-over` both proposed.
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review', {
    timeout: 180_000,
  });
  await expect(stepCard(page, 'script').locator('.badge').first()).toHaveText('Waiting for review');
  await expect(outputCard(page, 'script', 'Script').locator('.badge')).toHaveText('Proposed');
  await expect(outputCard(page, 'script', 'Voice-over').locator('.badge')).toHaveText('Proposed');

  const retried = await readEpisode(request, episode.id);
  const retryRun = retried.activeRunId!;
  expect(retryRun).not.toBe(threadId);
  expect(retryRun).not.toBe(failedRun);
  const tasks = (await storedEvents(retryRun))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
  // Exactly the failed task ran again: the `script` task that had already succeeded did not.
  expect(tasks).toContain('episode.script.voice-over');
  expect(tasks).not.toContain('episode.script.script');
  expect(tasks).not.toContain('episode.investigation.fact-sheet');

  // ---- 6. Approving both owner outputs releases the gate, and the episode finishes, so the
  //         retry really continued instead of stranding the run.
  await outputCard(page, 'script', 'Script').getByRole('button', { name: 'Approve' }).click();
  await expect(toastMessage(page, 'Output approved').first()).toBeVisible();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Held for review');
  await outputCard(page, 'script', 'Voice-over').getByRole('button', { name: 'Approve' }).click();
  await expect(outputCard(page, 'assembly', 'Video').locator('.badge')).toHaveText('Proposed', {
    timeout: 150_000,
  });
  await outputCard(page, 'assembly', 'Video').getByRole('button', { name: 'Approve' }).click();
  await expect(episodeHeader(page).locator('.badge').first()).toHaveText('Done', {
    timeout: 150_000,
  });
  await expect(draftLink(page)).toHaveAttribute('href', `/media/episodes/${episode.id}/draft.mp4`);
  expect(await runStatusOf(retryRun)).toBe('completed');
});

/** One run's current status, read from the run's own row. */
async function runStatusOf(runId: string): Promise<string | null> {
  const { runStatus } = await import('./support/video.js');
  return runStatus(runId);
}
