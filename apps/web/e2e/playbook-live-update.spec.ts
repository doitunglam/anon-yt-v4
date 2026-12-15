import {
  MOVE_SAMPLE,
  PASSED_REVIEW,
  activitySection,
  apiUrl,
  buildStatusBadge,
  checklist,
  countMoves,
  createMove,
  dropLiveStream,
  expectBuildStatus,
  liveSteps,
  moveBody,
  openMove,
  readVersion,
  recordEventRequests,
  resetPlaybook,
  runStatus,
  seedRun,
  statusBadge,
  storedEvents,
  toast,
  updateVersion,
} from './support/playbook.js';
import { TID, UI } from '../src/shared/ui/lib/test-ids.js';
import { expect, test } from './support/fixtures.js';

/**
 * Journey 2 (specs/changes/playbook/test-plan.md §2), phase A: the live-update journey. An unmatched
 * scene need creates a general proposed move and starts its build; the detail page streams the real
 * worker's steps over SSE, the connection is dropped mid-build, the page reconnects from the last
 * `afterSeq` without showing a step twice, and the passing checklist pauses at Proposed + Ready —
 * never auto-approved.
 *
 * Nothing about the run is mocked: the job is the real worker's with the deterministic builder. The
 * only two things the journey controls are the drop itself and when it happens — after the first
 * step has rendered, so the reconnect really carries the last seq the page saw.
 */
test('[REQ-playbook-006.S1] [REQ-playbook-008.S3] [REQ-playbook-014.S5] [REQ-playbook-010.S1] an unmatched scene need builds over live SSE, a dropped stream reconnects from afterSeq without duplicates, and the passing checklist pauses at ready', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetPlaybook();

  // ---- 1. Resolve an unmatched scene need from /playbook via Test scene need modal:
  //         it creates a general move, toasts Move created, and navigates to /playbook/$moveId.
  await page.goto('/playbook');
  await expect(page.getByText(/No moves yet/i)).toBeVisible();

  await page.getByRole('button', { name: 'Test scene need' }).click();
  const modal = page.getByRole('dialog', { name: 'Test scene need' });
  await modal.getByRole('textbox', { name: 'Intent' }).fill('Show how cash flows through subsidiaries in 2024');
  await modal.getByRole('textbox', { name: 'Feel' }).fill('clarity');
  await modal.getByRole('combobox', { name: 'Evidence' }).click();
  await page.getByRole('option', { name: 'mechanism' }).click();
  await modal.getByRole('checkbox', { name: 'phrase' }).check();
  await modal.getByRole('checkbox', { name: 'series' }).check();
  await modal.getByRole('checkbox', { name: 'figure' }).uncheck();

  const streamRequests = recordEventRequests(page);
  const resolved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/playbook/resolve-scene-need') &&
      response.request().method() === 'POST',
  );
  await modal.getByRole('button', { name: 'Find or create move' }).click();
  await expect(toast(page, 'Move created')).toBeVisible();
  const resolvedBody = (await (await resolved).json()) as {
    outcome: string;
    runId: string;
    move: { id: string; name: string };
    version: { versionNumber: number; status: string; buildStatus: string };
  };
  expect(resolvedBody.outcome).toBe('created');
  expect(resolvedBody.runId).not.toBe('');
  expect(resolvedBody.move.name).not.toMatch(/\d/);
  expect(resolvedBody.version).toMatchObject({
    versionNumber: 1,
    status: 'proposed',
    buildStatus: 'building',
  });

  // ---- 2. Auto-navigated to /playbook/$moveId: v1 is Proposed + Building, streaming from worker.
  await expect(page).toHaveURL(new RegExp(`/playbook/${resolvedBody.move.id}$`));
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expectBuildStatus(page, 'Building');
  // Never auto-approved: no Approve until the checklist passes and the run pauses.
  await expect(page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);
  await expect(liveSteps(page).filter({ hasText: 'playbook.move.draft' })).toHaveCount(1, {
    timeout: 30_000,
  });

  // ---- 3. Drop the stream mid-build and let the page reconnect on its own, from the last seq.
  const stepsBeforeDrop = await liveSteps(page).allTextContents();
  await dropLiveStream(page);
  await expect
    .poll(() => streamRequests.filter((path) => path.includes('afterSeq')).length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  const reconnect = streamRequests.find((path) => path.includes('afterSeq'))!;
  const seenSeq = Number.parseInt(/afterSeq=(\d+)/.exec(reconnect)![1]!, 10);
  expect(seenSeq).toBeGreaterThan(0);
  // The reconnect asks for what it has not shown yet: the last seq it saw, nothing earlier.
  expect(seenSeq).toBeGreaterThanOrEqual(stepsBeforeDrop.length);

  // ---- 4. Live steps keep arriving after the reconnect and never carry a duplicate step.
  await expect
    .poll(async () => (await liveSteps(page).allTextContents()).length, {
      timeout: 30_000,
    })
    .toBeGreaterThan(stepsBeforeDrop.length);
  const buildingSteps = await liveSteps(page).allTextContents();
  expect(buildingSteps.length).toBe(new Set(buildingSteps).size);

  // ---- 5. The build pauses at Proposed + Ready with a passing checklist, never auto-approving.
  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expect(checklist(page).getByText('Passed', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Reject' })).toBeEnabled();
  await expect(statusBadge(page)).not.toHaveText('Approved');

  // The same state read back over HTTP: the run paused, the checklist passed, nothing approved.
  const detail = (await (
    await page.request.get(`${apiUrl()}/playbook/moves/${resolvedBody.move.id}`)
  ).json()) as {
    versions: Array<{
      status: string;
      buildStatus: string;
      reviewRun: { passed: boolean } | null;
      sample: unknown;
    }>;
  };
  expect(detail.versions).toHaveLength(1);
  expect(detail.versions[0]).toMatchObject({ status: 'proposed', buildStatus: 'ready' });
  expect(detail.versions[0]!.reviewRun!.passed).toBe(true);
  expect(detail.versions[0]!.sample).not.toBeNull();
  expect(await countMoves()).toBe(1);

  // The pause is real: this run is awaiting_approval and its last stored event is the pause.
  const runEvents = await storedEvents(resolvedBody.runId);
  expect(runEvents.at(-1)).toMatchObject({ type: 'awaiting_approval' });
  expect(runEvents.some((event) => event.type === 'step')).toBe(true);
  expect(await runStatus(resolvedBody.runId)).toBe('awaiting_approval');
});

/**
 * Journey 2 (specs/changes/playbook/test-plan.md §2), phase B: retry, then approve. A build whose
 * finalize step failed transiently shows the failure banner naming `playbook.move.finalize`; the
 * owner's Retry resumes the version's own checkpoint thread and streams the finalize step to
 * `completed`, and the version settles to Approved + Ready — never claiming Approved while it is
 * still building — and it survives a reload.
 *
 * The build and its checkpoint are the real worker's: the move is built from the detail page and
 * pauses at Ready on its own run. The failed finalize is then seeded as the rows the worker's
 * failure write leaves (the resume run failed, the version failed at finalize on that run but still
 * holding the original checkpoint thread), because the deterministic builder cannot be told to fail
 * one node by environment. Everything the journey asserts after the Retry click is the real worker:
 * it resumes the saved thread with the owner's durable approval, emits only `finalize`, never
 * `draft`, and completes the run.
 */
test('[REQ-playbook-020.S6] [REQ-playbook-009.S2] [REQ-playbook-014.S1] the owner retries a failed finalize and approves the move to a finalized Approved version over live SSE', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await resetPlaybook();

  // ---- Build the move for real from its detail page: it pauses at Proposed + Ready.
  const created = await createMove(request, moveBody());
  const versionId = created.move.versions[0]!.id;
  await openMove(page, created.move.id, 'Number Lands');
  await expectBuildStatus(page, 'Idle');
  await page.getByRole('button', { name: 'Build Version' }).click();
  await expect(toast(page, 'Build started')).toBeVisible();
  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled();

  const built = await readVersion(versionId);
  const checkpointThread = built!.activeRunId!;
  expect(built!.threadId).toBe(checkpointThread);
  expect(
    (await storedEvents(checkpointThread)).some((event) => event.type === 'awaiting_approval'),
  ).toBe(true);

  // ---- The worker's own transient failure write: the owner's approval was accepted (the version
  //      entered building) and its resume run failed at playbook.move.finalize.
  const failedResumeRun = 'run_seeded_finalize_failure';
  await seedRun(failedResumeRun, 'failed', `playbook-move:${created.move.key}:v1`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'resumed', payload: { approved: true } },
    {
      type: 'failed',
      payload: { failedTask: 'playbook.move.finalize', error: 'Finalize step crashed' },
    },
  ]);
  await updateVersion(versionId, {
    status: 'proposed',
    buildStatus: 'failed',
    activeRunId: failedResumeRun,
    threadId: checkpointThread,
    retryCount: 0,
    failedTask: 'playbook.move.finalize',
    failedError: 'Finalize step crashed',
  });

  await page.reload();
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expectBuildStatus(page, 'Failed');
  const failure = activitySection(page);
  await expect(failure).toBeVisible();
  await expect(failure.getByTestId(TID.moveFailedTaskCode)).toHaveText('playbook.move.finalize');
  await expect(failure).toContainText('Finalize step crashed');
  // A transient failure offers Retry, and the version is not approved yet.
  await expect(failure.getByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name })).toBeEnabled();
  await expect(page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);

  // ---- Retry: a new run on the version's own checkpoint thread, resumed with the durable
  //      approval, so it runs finalize and completes instead of pausing again.
  await failure.getByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name }).click();
  await expect(toast(page, 'Retry started')).toBeVisible();
  await expect(page.getByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name })).toHaveCount(0);
  await expectBuildStatus(page, 'Building');
  // Never claims Approved while the finalize is still in flight.
  await expect(statusBadge(page)).toHaveText('Proposed');

  await expect(statusBadge(page)).toHaveText('Approved', { timeout: 60_000 });
  await expect(buildStatusBadge(page)).toHaveCount(0);
  await expect(page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);
  await expect(page.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name })).toHaveCount(0);
  await expect(checklist(page).getByText('Passed', { exact: true }).first()).toBeVisible();
  await expect(activitySection(page)).toHaveCount(0);

  // The retry kept the version's original checkpoint thread, counted itself as retry 1, and its run
  // resumed the saved checkpoint: it emitted finalize and completed, never re-running draft.
  const retried = await readVersion(versionId);
  expect(retried).toMatchObject({
    status: 'approved',
    buildStatus: 'ready',
    threadId: checkpointThread,
    retryCount: 1,
    failedTask: null,
  });
  const retryRunId = retried!.activeRunId!;
  expect(retryRunId).not.toBe(checkpointThread);
  expect(retryRunId).not.toBe(failedResumeRun);
  const retrySteps = (await storedEvents(retryRunId))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
  expect(retrySteps).toContain('playbook.move.finalize');
  expect(retrySteps).not.toContain('playbook.move.draft');
  const retryEvents = await storedEvents(retryRunId);
  expect(retryEvents.at(-1)).toMatchObject({ type: 'completed' });
  expect(await runStatus(retryRunId)).toBe('completed');

  // ---- It persists across a reload: the server locks the version, not the page.
  await page.reload();
  await expect(statusBadge(page)).toHaveText('Approved');
  // P3-R3: an approved version shows no build status pill.
  await expect(buildStatusBadge(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
});

/**
 * Journey 2 (specs/changes/playbook/test-plan.md §2), phase C: retry a review failure, then
 * approve. A build whose review step failed transiently shows the failure banner naming
 * `playbook.move.review`; the owner's Retry re-enters at that failed task on the version's own
 * checkpoint thread, streams review to `Proposed` + `Ready` (the approval pause), and the owner's
 * Approve then finalizes to Approved. The retry never re-runs `playbook.move.draft`.
 *
 * The build itself is the real worker's: the move is built from the detail page and pauses at Ready
 * on its own run, so the version's checkpoint thread really holds the approval pause. The review
 * failure is seeded as the rows the worker's failure write leaves on that thread, because the
 * deterministic builder cannot be told to fail one node from the environment. Everything the
 * journey asserts after the Retry click is the real worker.
 */
test('[REQ-playbook-011.S1] the owner retries a failed review and approves the move through the approval pause to a finalized Approved version over live SSE', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await resetPlaybook();

  // ---- Build the move for real from its detail page: it pauses at Proposed + Ready.
  const created = await createMove(request, moveBody());
  const versionId = created.move.versions[0]!.id;
  await openMove(page, created.move.id, 'Number Lands');
  await expectBuildStatus(page, 'Idle');
  await page.getByRole('button', { name: 'Build Version' }).click();
  await expect(toast(page, 'Build started')).toBeVisible();
  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled();

  const built = await readVersion(versionId);
  const checkpointThread = built!.activeRunId!;
  expect(built!.threadId).toBe(checkpointThread);
  expect(
    (await storedEvents(checkpointThread)).some((event) => event.type === 'awaiting_approval'),
  ).toBe(true);

  // ---- The worker's own transient review failure: the run failed at playbook.move.review while
  //      the version kept its checkpoint thread, whose saved state is the approval pause.
  const failedReviewRun = 'run_seeded_review_failure';
  await seedRun(failedReviewRun, 'failed', `playbook-move:${created.move.key}:v1`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'step', payload: { node: 'playbook.move.draft' } },
    { type: 'step', payload: { node: 'playbook.move.measure' } },
    { type: 'step', payload: { node: 'playbook.move.review' } },
    { type: 'failed', payload: { failedTask: 'playbook.move.review', error: 'Review step crashed' } },
  ]);
  await updateVersion(versionId, {
    status: 'proposed',
    buildStatus: 'failed',
    activeRunId: failedReviewRun,
    threadId: checkpointThread,
    retryCount: 0,
    failedTask: 'playbook.move.review',
    failedError: 'Review step crashed',
    reviewRun: null,
  });

  await page.reload();
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expectBuildStatus(page, 'Failed');
  const failure = activitySection(page);
  await expect(failure).toBeVisible();
  await expect(failure.getByTestId(TID.moveFailedTaskCode)).toHaveText('playbook.move.review');
  await expect(failure).toContainText('Review step crashed');
  await expect(failure.getByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name })).toBeEnabled();
  // A review failure is retryable, so the version is not paused for approval yet.
  await expect(page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);

  // ---- Retry: the new run re-enters at the failed review on the version's own checkpoint thread
  //      and reaches the approval pause instead of returning above it.
  await failure.getByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name }).click();
  await expect(toast(page, 'Retry started')).toBeVisible();
  await expect(page.getByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name })).toHaveCount(0);
  await expectBuildStatus(page, 'Building');

  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
  await expect(statusBadge(page)).toHaveText('Proposed');
  await expect(checklist(page).getByText('Passed', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toBeEnabled();

  const paused = await readVersion(versionId);
  expect(paused).toMatchObject({
    status: 'proposed',
    buildStatus: 'ready',
    threadId: checkpointThread,
    retryCount: 1,
    failedTask: null,
  });
  const retryRunId = paused!.activeRunId!;
  expect(retryRunId).not.toBe(checkpointThread);
  expect(retryRunId).not.toBe(failedReviewRun);
  expect(await runStatus(retryRunId)).toBe('awaiting_approval');
  const retrySteps = (await storedEvents(retryRunId))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
  // The retry re-ran the task that failed, and never restarted from draft.
  expect(retrySteps).toContain('playbook.move.review');
  expect(retrySteps).not.toContain('playbook.move.draft');

  // ---- Approve: the paused run resumes on the same checkpoint thread and finalizes.
  await page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }).click();
  await expect(statusBadge(page)).toHaveText('Approved', { timeout: 60_000 });
  await expect(buildStatusBadge(page)).toHaveCount(0);
  await expect(page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name })).toHaveCount(0);
  await expect(activitySection(page)).toHaveCount(0);

  const approved = await readVersion(versionId);
  expect(approved).toMatchObject({
    status: 'approved',
    buildStatus: 'ready',
    threadId: checkpointThread,
    retryCount: 1,
    failedTask: null,
  });
  const approveRunId = approved!.activeRunId!;
  expect(approveRunId).not.toBe(checkpointThread);
  expect(await runStatus(approveRunId)).toBe('completed');
  const approveSteps = (await storedEvents(approveRunId))
    .filter((event) => event.type === 'step')
    .map((event) => String(event.payload.node));
  expect(approveSteps).toContain('playbook.move.finalize');
  expect(approveSteps).not.toContain('playbook.move.draft');

  // ---- It persists across a reload: the server locks the version, not the page.
  await page.reload();
  await expect(statusBadge(page)).toHaveText('Approved');
  // P3-R3: an approved version shows no build status pill.
  await expect(buildStatusBadge(page)).toHaveCount(0);
});

test('[REQ-playbook-ui-004.S1] activity zone is omitted when idle and renders canonical Code steps in Timeline while building', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  await resetPlaybook();
  const created = await createMove(request, moveBody());
  await openMove(page, created.move.id, 'Number Lands');

  await expectBuildStatus(page, 'Idle');
  await expect(activitySection(page)).toHaveCount(0);

  await page.getByRole(UI.buildVersionButton.role, { name: UI.buildVersionButton.name }).click();
  await expect(toast(page, 'Build started')).toBeVisible();
  await expect(activitySection(page)).toBeVisible();
  await expect(activitySection(page).getByText('playbook.move.draft')).toBeVisible({
    timeout: 30_000,
  });
  await expect(activitySection(page).getByText('playbook.move.measure')).toBeVisible({
    timeout: 30_000,
  });
  await expect(activitySection(page).getByText('playbook.move.review')).toBeVisible({
    timeout: 30_000,
  });
  await expectBuildStatus(page, 'Ready', { timeout: 60_000 });
});

test('[REQ-playbook-ui-004.S4] dropped SSE stream shows Reconnecting, passes afterSeq, drops duplicate seq, and ignores foreign runId', async ({
  page,
  request,
}) => {
  await resetPlaybook();
  const created = await createMove(request, moveBody());
  const moveId = created.move.id;
  const v1Id = created.move.versions[0]!.id;
  await seedRun('run_pb_1', 'running', `playbook-move:${created.move.key}:v1`, [
    { type: 'queued' },
    { type: 'running' },
  ]);
  await updateVersion(v1Id, {
    status: 'proposed',
    buildStatus: 'building',
    activeRunId: 'run_pb_1',
    threadId: 'run_pb_1',
  });

  let streamCount = 0;
  const seenUrls: string[] = [];
  let getMoveCount = 0;
  page.on('request', (req) => {
    if (req.url().endsWith(`/playbook/moves/${moveId}`) && req.method() === 'GET') {
      getMoveCount += 1;
    }
  });

  await page.route(`**/playbook/versions/${v1Id}/events*`, async (route) => {
    streamCount += 1;
    seenUrls.push(route.request().url());
    if (streamCount === 1) {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: [
          'id: 1\ndata: {"seq":1,"runId":"run_pb_1","type":"queued","at":"2026-12-10T10:00:00.000Z"}\n\n',
          'id: 2\ndata: {"seq":2,"runId":"run_pb_1","type":"step","node":"playbook.move.draft","at":"2026-12-10T10:00:01.000Z"}\n\n',
        ].join(''),
      });
      return;
    }
    if (streamCount === 2) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: [
        'id: 2\ndata: {"seq":2,"runId":"run_pb_1","type":"step","node":"playbook.move.draft","at":"2026-12-10T10:00:01.000Z"}\n\n',
        'id: 9\ndata: {"seq":9,"runId":"run_other","type":"step","node":"playbook.move.foreign","at":"2026-12-10T10:00:02.000Z"}\n\n',
        'id: 3\ndata: {"seq":3,"runId":"run_pb_1","type":"step","node":"playbook.move.measure","at":"2026-12-10T10:00:03.000Z"}\n\n',
      ].join(''),
    });
  });

  await openMove(page, moveId, 'Number Lands');
  await expect(activitySection(page).getByText('playbook.move.measure')).toBeVisible({
    timeout: 15_000,
  });
  await expect(activitySection(page).getByText('playbook.move.draft')).toHaveCount(1);
  await expect(activitySection(page).getByText('playbook.move.foreign')).toHaveCount(0);
  expect(seenUrls.some((u) => u.includes('afterSeq=2'))).toBe(true);
  expect(getMoveCount).toBeGreaterThanOrEqual(2);
});

test('[REQ-playbook-ui-004.S5] async Approve waits for server confirmation and survives replayed awaiting_approval', async ({
  page,
  request,
}) => {
  await resetPlaybook();
  const created = await createMove(request, moveBody());
  const moveId = created.move.id;
  const v1Id = created.move.versions[0]!.id;
  await seedRun('run_pb_2', 'awaiting_approval', `playbook-move:${created.move.key}:v1`, [
    { type: 'queued' },
    { type: 'running' },
    { type: 'awaiting_approval', payload: { prompt: 'Approve playbook move version' } },
  ]);
  await updateVersion(v1Id, {
    status: 'proposed',
    buildStatus: 'ready',
    activeRunId: 'run_pb_2',
    threadId: 'run_pb_2',
    sample: MOVE_SAMPLE,
    reviewRun: PASSED_REVIEW,
  });

  let approveClicked = false;
  let streamCompleted = false;
  await page.route(`**/playbook/versions/${v1Id}/approve`, async (route) => {
    approveClicked = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, runId: 'run_pb_2', status: 'proposed' }),
    });
  });
  await page.route(`**/playbook/moves/${moveId}`, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    if (!approveClicked) {
      json.versions[0].status = 'proposed';
      json.versions[0].buildStatus = 'ready';
    } else if (!streamCompleted) {
      json.versions[0].status = 'proposed';
      json.versions[0].buildStatus = 'building';
    } else {
      json.versions[0].status = 'approved';
      json.versions[0].buildStatus = 'ready';
      json.versions[0].activeRunId = null;
    }
    await route.fulfill({ response: res, json });
  });
  await page.route(`**/playbook/versions/${v1Id}/events*`, async (route) => {
    streamCompleted = true;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: [
        'id: 1\ndata: {"seq":1,"runId":"run_pb_2","type":"awaiting_approval","prompt":"Approve","at":"2026-12-10T10:00:00.000Z"}\n\n',
        'id: 2\ndata: {"seq":2,"runId":"run_pb_2","type":"resumed","approved":true,"at":"2026-12-10T10:00:01.000Z"}\n\n',
        'id: 3\ndata: {"seq":3,"runId":"run_pb_2","type":"step","node":"playbook.move.finalize","at":"2026-12-10T10:00:02.000Z"}\n\n',
        'id: 4\ndata: {"seq":4,"runId":"run_pb_2","type":"completed","output":"done","at":"2026-12-10T10:00:03.000Z"}\n\n',
      ].join(''),
    });
  });

  await openMove(page, moveId, 'Number Lands');
  await page.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }).click();
  await expect(statusBadge(page)).toHaveText('Approved', { timeout: 15_000 });
  await expect(activitySection(page)).toHaveCount(0);
});
