import type { MoveVersionDetail } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http, type OrpcErrorBody } from '../support/channel-api.js';
import {
  applyWorkerReadyWrite,
  appendRunEvent,
  approveVersion,
  countVersions,
  createMove,
  FAILED_REVIEW,
  getMove,
  insertVersion,
  jobsOfVersion,
  jobsOfVersionKind,
  listPlaybookJobs,
  moveBody,
  PASSED_REVIEW,
  readVersion,
  rejectVersion,
  retryMoveBuild,
  runStatus,
  seedRun,
  setRunStatus,
  storedEvents,
  updateVersion,
} from '../support/playbook-api.js';

describe('playbook move build and lifecycle HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-playbook-003.S2] POST /playbook/versions/{id}/reject on a paused proposed version closes its awaiting_approval run and keeps the earlier approved version', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-paused', name: 'Number Lands Paused' }),
    );
    const moveId = created.move.id;
    const v1Id = created.move.versions[0]!.id;
    await updateVersion(e2e, v1Id, { status: 'approved', buildStatus: 'ready' });

    const pausedRun = 'run_paused_reject';
    await seedRun(e2e, pausedRun, 'awaiting_approval', [
      { type: 'queued', payload: { startInput: { versionId: 'mv_paused', mode: 'create' } } },
      { type: 'running' },
      { type: 'awaiting_approval', payload: { prompt: 'Approve the move?' } },
    ]);
    await insertVersion(e2e, {
      id: 'mv_paused_v2',
      moveId,
      versionNumber: 2,
      intent: 'A paused second pass.',
      status: 'proposed',
      buildStatus: 'ready',
      activeRunId: pausedRun,
      threadId: pausedRun,
      reviewRun: { passed: true, rounds: [] },
    });

    const rejected = await http(e2e)
      .post('/playbook/versions/mv_paused_v2/reject')
      .send({ note: 'Too busy' })
      .expect(200);

    expect(rejected.body).toMatchObject({
      ok: true,
      version: {
        id: 'mv_paused_v2',
        status: 'rejected',
        buildStatus: 'idle',
        notes: 'Too busy',
        failedTask: null,
        failedError: null,
      },
    });
    // N2: the earlier approved version is untouched…
    expect(
      (await getMove(e2e, moveId)).versions.find((version) => version.id === v1Id),
    ).toMatchObject({
      status: 'approved',
      buildStatus: 'ready',
    });
    // …and the paused run is cancelled with a terminal cancelled event, never left awaiting.
    const run = await e2e.database.pool.query<{ status: string }>(
      'SELECT status FROM runs WHERE id = $1',
      [pausedRun],
    );
    expect(run.rows[0]!.status).toBe('cancelled');
    const events = await e2e.database.pool.query<{ seq: number; type: string }>(
      'SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq',
      [pausedRun],
    );
    expect(events.rows.map((event) => event.type)).toEqual([
      'queued',
      'running',
      'awaiting_approval',
      'cancelled',
    ]);
  });

  it('[REQ-playbook-003.S3] disallowed lifecycle transitions answer 409 and a blank revise answers 400, creating no version or job', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-guarded', name: 'Number Lands Guarded' }),
    );
    const moveId = created.move.id;
    const v1Id = created.move.versions[0]!.id;

    // An already rejected version cannot be rejected again.
    await http(e2e).post(`/playbook/versions/${v1Id}/reject`).send({}).expect(200);
    const rejectAgain = await http(e2e).post(`/playbook/versions/${v1Id}/reject`).send({});
    expect(rejectAgain.status).toBe(409);
    expect(rejectAgain.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version is already rejected',
    });

    // build on rejected.
    const buildRejected = await http(e2e).post(`/playbook/versions/${v1Id}/build`).send({});
    expect(buildRejected.status).toBe(409);
    const buildRejectedBody = buildRejected.body as OrpcErrorBody;
    expect(buildRejectedBody).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(buildRejectedBody.message).toContain('Only proposed move versions can be built');
    expect(buildRejectedBody.message).toContain('rejected');

    // build on ready and on building.
    const ready = await createMove(
      e2e,
      moveBody({ key: 'number-lands-ready', name: 'Number Lands Ready' }),
    );
    const readyVersionId = ready.move.versions[0]!.id;
    await updateVersion(e2e, readyVersionId, {
      buildStatus: 'ready',
      reviewRun: { passed: true, rounds: [] },
    });
    const buildReady = await http(e2e).post(`/playbook/versions/${readyVersionId}/build`).send({});
    expect(buildReady.status).toBe(409);
    expect(buildReady.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version must be idle or failed to build',
    });

    const building = await createMove(
      e2e,
      moveBody({ key: 'number-lands-building', name: 'Number Lands Building', startBuild: true }),
    );
    const buildingVersionId = building.move.versions[0]!.id;
    const buildBuilding = await http(e2e)
      .post(`/playbook/versions/${buildingVersionId}/build`)
      .send({});
    expect(buildBuilding.status).toBe(409);
    expect(buildBuilding.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version is already building',
    });

    // reviseMove while a version of the move is building, and with whitespace-only notes.
    const reviseBuilding = await http(e2e)
      .post(`/playbook/moves/${building.move.id}/revise`)
      .send({ notes: 'Try again' });
    expect(reviseBuilding.status).toBe(409);
    expect(reviseBuilding.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'A version of this move is already building',
    });

    const blankNotes = await http(e2e)
      .post(`/playbook/moves/${ready.move.id}/revise`)
      .send({ notes: '   ' });
    expect(blankNotes.status).toBe(400);
    expect(blankNotes.body as OrpcErrorBody).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect((blankNotes.body as OrpcErrorBody).data?.issues?.map((issue) => issue.path)).toEqual([
      ['notes'],
    ]);

    // N3: none of the refused calls created a version or a job.
    expect(await countVersions(e2e, moveId)).toBe(1);
    expect(await countVersions(e2e, ready.move.id)).toBe(1);
    expect(await countVersions(e2e, building.move.id)).toBe(1);
    expect(
      jobsOfVersionKind(await listPlaybookJobs(), readyVersionId, 'playbook-move:start'),
    ).toHaveLength(0);
    expect(
      jobsOfVersionKind(await listPlaybookJobs(), buildingVersionId, 'playbook-move:start'),
    ).toHaveLength(1);
  });

  it('[REQ-playbook-003.S5] POST /playbook/versions/{id}/build transitions idle and failed proposed versions to building, clears the failure, and enqueues start', async () => {
    // Case 1: an idle version, built with notes.
    const idle = await createMove(
      e2e,
      moveBody({ key: 'number-lands-build-idle', name: 'Number Lands Build Idle' }),
    );
    const idleVersionId = idle.move.versions[0]!.id;

    const builtIdle = await http(e2e)
      .post(`/playbook/versions/${idleVersionId}/build`)
      .send({ notes: 'Focus on clean layout' })
      .expect(200);

    expect(builtIdle.body).toMatchObject({
      version: {
        id: idleVersionId,
        status: 'proposed',
        buildStatus: 'building',
        notes: 'Focus on clean layout',
        reviewRun: null,
        failedTask: null,
        failedError: null,
      },
    });
    const idleRunId = (builtIdle.body as { runId: string }).runId;
    expect(idleRunId).toMatch(/^[0-9a-f-]{36}$/);
    expect((builtIdle.body as { version: MoveVersionDetail }).version.activeRunId).toBe(idleRunId);
    // The run and its seq-1 queued event exist, and one start job carries them.
    const idleRun = await e2e.database.pool.query<{ status: string }>(
      'SELECT status FROM runs WHERE id = $1',
      [idleRunId],
    );
    expect(idleRun.rows[0]!.status).toBe('queued');
    const idleEvents = await e2e.database.pool.query<{ seq: number; type: string }>(
      'SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq',
      [idleRunId],
    );
    expect(idleEvents.rows).toEqual([{ seq: 1, type: 'queued' }]);
    const idleJobs = jobsOfVersionKind(
      await listPlaybookJobs(),
      idleVersionId,
      'playbook-move:start',
    );
    expect(idleJobs).toHaveLength(1);
    expect(idleJobs[0]!.jobId).toBe(`${idleRunId}-playbook-move-start`);
    expect(idleJobs[0]!.data).toMatchObject({
      runId: idleRunId,
      moveId: idle.move.id,
      versionId: idleVersionId,
      mode: 'create',
      ownerNotes: 'Focus on clean layout',
    });
    expect((idleJobs[0]!.data as { initialSpec: { intent: string } }).initialSpec.intent).toBe(
      'Land one defining figure cleanly on screen.',
    );

    // Case 2: a failed version, whose failure and review run are cleared by the fresh build.
    const failed = await createMove(
      e2e,
      moveBody({ key: 'number-lands-build-failed', name: 'Number Lands Build Failed' }),
    );
    const failedVersionId = failed.move.versions[0]!.id;
    await seedRun(e2e, 'run_failed_build', 'failed', [
      { type: 'queued', payload: { startInput: { versionId: failedVersionId, mode: 'create' } } },
      { type: 'running' },
      { type: 'failed', payload: { error: 'Model timeout', failedTask: 'playbook.move.review' } },
    ]);
    await updateVersion(e2e, failedVersionId, {
      buildStatus: 'failed',
      activeRunId: 'run_failed_build',
      threadId: 'run_failed_build',
      failedTask: 'playbook.move.review',
      failedError: 'Model timeout',
      reviewRun: { passed: false, rounds: [] },
      retryCount: 2,
    });

    const builtFailed = await http(e2e)
      .post(`/playbook/versions/${failedVersionId}/build`)
      .send({})
      .expect(200);

    expect(builtFailed.body).toMatchObject({
      version: {
        id: failedVersionId,
        status: 'proposed',
        buildStatus: 'building',
        reviewRun: null,
        failedTask: null,
        failedError: null,
      },
    });
    const failedRunId = (builtFailed.body as { runId: string }).runId;
    expect(failedRunId).not.toBe('run_failed_build');
    // A fresh build starts a new checkpoint thread for the version (REQ-playbook-020 M5).
    const stored = await e2e.database.pool.query<{
      thread_id: string | null;
      active_run_id: string | null;
    }>('SELECT thread_id, active_run_id FROM playbook_move_versions WHERE id = $1', [
      failedVersionId,
    ]);
    expect(stored.rows[0]).toEqual({ thread_id: failedRunId, active_run_id: failedRunId });
    expect(
      jobsOfVersionKind(await listPlaybookJobs(), failedVersionId, 'playbook-move:start'),
    ).toHaveLength(1);
  });

  it('[REQ-playbook-003.S1] an approved version is immutable and POST /playbook/moves/{id}/revise creates a clean v2', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-revise', name: 'Number Lands Revise' }),
    );
    const moveId = created.move.id;
    const v1Id = created.move.versions[0]!.id;
    await seedRun(e2e, 'run_approved_v1', 'completed', [
      { type: 'queued' },
      { type: 'running' },
      { type: 'awaiting_approval', payload: { prompt: 'Approve?' } },
      { type: 'completed' },
    ]);
    await updateVersion(e2e, v1Id, {
      status: 'approved',
      buildStatus: 'ready',
      activeRunId: 'run_approved_v1',
      threadId: 'run_approved_v1',
      reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
      sample: {
        narrationText: 'A figure lands.',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '42', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 2 }],
      },
    });
    const v1Before = await getMove(e2e, moveId);

    // Each lifecycle action on the approved version answers CONFLICT and leaves v1 untouched.
    for (const action of ['reject', 'build', 'approve', 'retry'] as const) {
      const refused = await http(e2e).post(`/playbook/versions/${v1Id}/${action}`).send({});
      expect(refused.status, action).toBe(409);
      expect((refused.body as OrpcErrorBody).code, action).toBe('CONFLICT');
    }
    expect(await getMove(e2e, moveId)).toEqual(v1Before);

    // Revise creates v2 proposed + building with only the spec copied.
    const revised = await http(e2e)
      .post(`/playbook/moves/${moveId}/revise`)
      .send({ notes: 'Add a compact variant' })
      .expect(200);
    const v2 = (revised.body as { version: MoveVersionDetail }).version;
    const runId = (revised.body as { runId: string }).runId;

    expect(v2).toMatchObject({
      moveId,
      versionNumber: 2,
      status: 'proposed',
      buildStatus: 'building',
      notes: 'Add a compact variant',
      sample: null,
      reviewRun: null,
      activeRunId: runId,
      failedTask: null,
      failedError: null,
      retryCount: 0,
      intent: 'Land one defining figure cleanly on screen.',
      evidenceTypes: ['magnitude'],
      useWhen: 'A single figure carries the beat.',
      avoidWhen: 'Comparing multiple figures.',
      carries: 'graphic',
      family: 'document',
      slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
      variants: ['default', 'compact'],
      beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
    });
    // N1: v1 is exactly as it was.
    const detail = await getMove(e2e, moveId);
    expect(detail.versions.map((version) => version.versionNumber)).toEqual([2, 1]);
    expect(detail.versions.find((version) => version.id === v1Id)).toEqual(v1Before.versions[0]);
    expect(detail.activeVersionId).toBe(v1Id);
    const jobs = jobsOfVersionKind(await listPlaybookJobs(), v2.id, 'playbook-move:start');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.jobId).toBe(`${runId}-playbook-move-start`);
    expect(jobs[0]!.data).toMatchObject({
      runId,
      moveId,
      versionId: v2.id,
      versionNumber: 2,
      mode: 'revise',
      ownerNotes: 'Add a compact variant',
    });
  });

  it('[REQ-playbook-003.S1] the four owner actions on an approved version all answer 409 and leave it untouched', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-immutable', name: 'Number Lands Immutable' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
      threadId: 'run_approved_immutable',
    });
    await seedRun(e2e, 'run_approved_immutable', 'completed', [
      { type: 'queued' },
      { type: 'completed' },
    ]);

    const expected: Record<string, string> = {
      reject: 'Approved move versions are immutable and cannot be rejected',
      build: 'Only proposed move versions can be built (current status: "approved")',
      approve: 'Move version is already approved',
      retry: 'Only proposed move versions can be retried',
    };
    for (const [action, message] of Object.entries(expected)) {
      const refused = await http(e2e).post(`/playbook/versions/${versionId}/${action}`).send({});
      expect(refused.status, action).toBe(409);
      expect(refused.body as OrpcErrorBody, action).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message,
      });
    }
    // N1: the approved version and its run are exactly as they were.
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
      failedTask: null,
      failedError: null,
    });
    expect(await runStatus(e2e, 'run_approved_immutable')).toBe('completed');
  });

  it('[REQ-playbook-003.S2] POST /playbook/versions/{id}/reject on a proposed + building version cancels its running run', async () => {
    const built = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-reject-building',
        name: 'Number Lands Reject Building',
        startBuild: true,
      }),
    );
    const versionId = built.move.versions[0]!.id;
    const runId = built.runId!;
    await setRunStatus(e2e, runId, 'running');
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'running', '{}'::jsonb, 'trace_worker')`,
      [runId],
    );

    const rejected = await rejectVersion(e2e, versionId, 'Stop build');

    expect(rejected).toMatchObject({
      ok: true,
      version: {
        id: versionId,
        status: 'rejected',
        buildStatus: 'idle',
        notes: 'Stop build',
        failedTask: null,
        failedError: null,
      },
    });
    expect(await runStatus(e2e, runId)).toBe('cancelled');
    const events = await storedEvents(e2e, runId);
    expect(events.map((event) => event.type)).toEqual(['queued', 'running', 'cancelled']);
    expect(events[events.length - 1]!.payload).toMatchObject({ reason: 'Stop build' });
  });

  it('[REQ-playbook-003.S2] POST /playbook/versions/{id}/reject on an approved or already rejected version answers 409 and leaves it untouched', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-reject-guard', name: 'Number Lands Reject Guard' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });

    const approvedRefused = await http(e2e).post(`/playbook/versions/${versionId}/reject`).send({});
    expect(approvedRefused.status).toBe(409);
    expect(approvedRefused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Approved move versions are immutable and cannot be rejected',
    });
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'approved',
      buildStatus: 'ready',
    });

    // The same guard on an already rejected version.
    const rejectedOnce = await createMove(
      e2e,
      moveBody({ key: 'number-lands-rejected-once', name: 'Number Lands Rejected Once' }),
    );
    const rejectedVersionId = rejectedOnce.move.versions[0]!.id;
    await rejectVersion(e2e, rejectedVersionId);
    const rejectedTwice = await http(e2e)
      .post(`/playbook/versions/${rejectedVersionId}/reject`)
      .send({});
    expect(rejectedTwice.status).toBe(409);
    expect(rejectedTwice.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version is already rejected',
    });
    expect(await readVersion(e2e, rejectedVersionId)).toMatchObject({
      status: 'rejected',
      buildStatus: 'idle',
    });
  });

  it('[REQ-playbook-003.S5] POST /playbook/versions/{id}/build answers 409 CONFLICT for a ready, building, or rejected version and creates no run or job', async () => {
    // ready
    const ready = await createMove(
      e2e,
      moveBody({ key: 'number-lands-build-ready', name: 'Number Lands Build Ready' }),
    );
    const readyVersionId = ready.move.versions[0]!.id;
    await updateVersion(e2e, readyVersionId, {
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
      threadId: 'run_ready_thread',
    });
    const readyJobs = (await listPlaybookJobs()).filter(
      (job) => job.data.versionId === readyVersionId,
    );
    const readyRuns = await e2e.database.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM runs',
    );
    const refusedReady = await http(e2e)
      .post(`/playbook/versions/${readyVersionId}/build`)
      .send({});
    expect(refusedReady.status).toBe(409);
    expect(refusedReady.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version must be idle or failed to build',
    });
    expect(
      (await listPlaybookJobs()).filter((job) => job.data.versionId === readyVersionId),
    ).toHaveLength(readyJobs.length);
    const runsAfter = await e2e.database.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM runs',
    );
    expect(runsAfter.rows[0]!.n).toBe(readyRuns.rows[0]!.n);

    // building
    const building = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-build-busy',
        name: 'Number Lands Build Busy',
        startBuild: true,
      }),
    );
    const buildingVersionId = building.move.versions[0]!.id;
    const refusedBuilding = await http(e2e)
      .post(`/playbook/versions/${buildingVersionId}/build`)
      .send({});
    expect(refusedBuilding.status).toBe(409);
    expect(refusedBuilding.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version is already building',
    });
    expect(
      jobsOfVersionKind(await listPlaybookJobs(), buildingVersionId, 'playbook-move:start'),
    ).toHaveLength(1);

    // rejected
    const rejected = await createMove(
      e2e,
      moveBody({ key: 'number-lands-build-rejected', name: 'Number Lands Build Rejected' }),
    );
    const rejectedVersionId = rejected.move.versions[0]!.id;
    await rejectVersion(e2e, rejectedVersionId);
    const refusedRejected = await http(e2e)
      .post(`/playbook/versions/${rejectedVersionId}/build`)
      .send({});
    expect(refusedRejected.status).toBe(409);
    expect(refusedRejected.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Only proposed move versions can be built (current status: "rejected")',
    });
    expect(jobsOfVersion(await listPlaybookJobs(), rejectedVersionId)).toEqual([]);
    expect(await readVersion(e2e, rejectedVersionId)).toMatchObject({
      status: 'rejected',
      buildStatus: 'idle',
    });
  });

  it('[REQ-playbook-003.S1] a version procedure on an unknown versionId answers 404 NOT_FOUND', async () => {
    const missing = await http(e2e).post('/playbook/versions/mv_missing/build').send({});
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move version "mv_missing" was not found',
    });
  });

  it('[REQ-playbook-009.S1] POST /playbook/versions/{id}/approve on a paused ready version enters approving and enqueues one resume for the stored thread', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-approve-paused',
        name: 'Number Lands Approve Paused',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const runId = created.runId!;
    await setRunStatus(e2e, runId, 'awaiting_approval');
    await updateVersion(e2e, versionId, { buildStatus: 'ready', reviewRun: PASSED_REVIEW });

    const approved = await approveVersion(e2e, versionId, 'Clean beats');

    // M1/N1: status stays proposed, buildStatus moves to building at enqueue time.
    expect(approved).toEqual({ ok: true, runId, status: 'proposed' });
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'proposed',
      buildStatus: 'building',
      failedTask: null,
      failedError: null,
    });
    const resumes = jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:resume');
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.jobId).toBe(`${runId}-playbook-move-resume`);
    expect(resumes[0]!.data).toMatchObject({
      runId,
      versionId,
      approved: true,
      note: 'Clean beats',
      threadId: runId,
    });
  });

  it('[REQ-playbook-009.S1] approve after a retry resumes the stored original thread, not the retry run', async () => {
    // A build that failed transiently after its draft, then one retry.
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-approve-retry',
        name: 'Number Lands Approve Retry',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const originalRun = created.runId!;
    await setRunStatus(e2e, originalRun, 'failed');
    await updateVersion(e2e, versionId, {
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Model timeout',
    });

    const retried = await retryMoveBuild(e2e, versionId);
    expect(retried).toEqual({ runId: retried.runId, failedTask: 'playbook.move.review' });
    expect(retried.runId).not.toBe(originalRun);
    // The retry keeps the original checkpoint thread (REQ-playbook-016 N3, REQ-playbook-020 M5).
    expect(await readVersion(e2e, versionId)).toMatchObject({
      buildStatus: 'building',
      activeRunId: retried.runId,
      threadId: originalRun,
      retryCount: 1,
      failedTask: null,
      failedError: null,
    });

    // The retried run passes the checklist and pauses, then the owner approves.
    await setRunStatus(e2e, retried.runId, 'awaiting_approval');
    await updateVersion(e2e, versionId, { buildStatus: 'ready', reviewRun: PASSED_REVIEW });

    const approved = await approveVersion(e2e, versionId, 'Clean beats');

    expect(approved).toEqual({ ok: true, runId: retried.runId, status: 'proposed' });
    const resumes = jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:resume');
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.data).toMatchObject({
      runId: retried.runId,
      threadId: originalRun,
      approved: true,
    });
    expect((resumes[0]!.data as { threadId?: string }).threadId).not.toBe(retried.runId);
  });

  it('[REQ-playbook-009.S4] POST /playbook/versions/{id}/approve on a seeded ready version with no active run approves it directly and enqueues nothing', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-approve-seeded', name: 'Number Lands Approve Seeded' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, {
      buildStatus: 'ready',
      activeRunId: null,
      threadId: null,
      reviewRun: PASSED_REVIEW,
    });

    const approved = await approveVersion(e2e, versionId);

    expect(approved).toEqual({ ok: true, runId: null, status: 'approved' });
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'approved',
      buildStatus: 'ready',
      activeRunId: null,
      failedTask: null,
      failedError: null,
    });
    expect(jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:resume')).toEqual(
      [],
    );
  });

  it('[REQ-playbook-008.S2] POST /playbook/versions/{id}/approve on a failed checklist answers 409 and keeps status proposed', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-approve-failed', name: 'Number Lands Approve Failed' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, {
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Checklist exhausted',
      reviewRun: FAILED_REVIEW,
    });

    const refused = await http(e2e).post(`/playbook/versions/${versionId}/approve`).send({});

    expect(refused.status).toBe(409);
    expect(refused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version must be ready before approval (current buildStatus: "failed")',
    });
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'proposed',
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
    });
    expect(jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:resume')).toEqual(
      [],
    );
  });

  it('[REQ-playbook-008.S2] POST /playbook/versions/{id}/approve on a ready version whose checklist did not pass answers 409', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-approve-unpassed', name: 'Number Lands Approve Unpassed' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, { buildStatus: 'ready', reviewRun: FAILED_REVIEW });

    const refused = await http(e2e).post(`/playbook/versions/${versionId}/approve`).send({});

    expect(refused.status).toBe(409);
    expect(refused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version must pass the checklist before approval',
    });
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'proposed',
      buildStatus: 'ready',
    });
  });

  it('[REQ-playbook-009.S1] POST /playbook/versions/{id}/approve on an already approved or rejected version answers 409 and leaves it untouched', async () => {
    const approved = await createMove(
      e2e,
      moveBody({ key: 'number-lands-approve-twice', name: 'Number Lands Approve Twice' }),
    );
    const approvedVersionId = approved.move.versions[0]!.id;
    await updateVersion(e2e, approvedVersionId, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });
    const refusedApproved = await http(e2e)
      .post(`/playbook/versions/${approvedVersionId}/approve`)
      .send({});
    expect(refusedApproved.status).toBe(409);
    expect(refusedApproved.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version is already approved',
    });

    const rejected = await createMove(
      e2e,
      moveBody({ key: 'number-lands-approve-rejected', name: 'Number Lands Approve Rejected' }),
    );
    const rejectedVersionId = rejected.move.versions[0]!.id;
    await rejectVersion(e2e, rejectedVersionId);
    const refusedRejected = await http(e2e)
      .post(`/playbook/versions/${rejectedVersionId}/approve`)
      .send({});
    expect(refusedRejected.status).toBe(409);
    expect(refusedRejected.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Cannot approve a rejected move version',
    });
    expect(await readVersion(e2e, rejectedVersionId)).toMatchObject({ status: 'rejected' });
  });

  it('[REQ-playbook-009.S1] POST /playbook/versions/{id}/approve and /reject on an unknown versionId answer NOT_FOUND', async () => {
    // moveEvents NOT_FOUND is proved in playbook-events.e2e-spec.ts; this case covers the two
    // POST actions whose controller path reaches the version guard first.
    for (const action of ['approve', 'reject'] as const) {
      const missing = await http(e2e).post(`/playbook/versions/mv_missing/${action}`).send({});
      expect(missing.status, action).toBe(404);
      expect(missing.body as OrpcErrorBody, action).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Move version "mv_missing" was not found',
      });
    }
  });

  it('[REQ-playbook-011.S2] POST /playbook/versions/{id}/retry on a transient failure moves to building, increments retryCount, and enqueues one retry on the original thread', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-retry-transient',
        name: 'Number Lands Retry Transient',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const originalRun = created.runId!;
    await setRunStatus(e2e, originalRun, 'failed');
    await appendRunEvent(e2e, originalRun, 'running');
    await appendRunEvent(e2e, originalRun, 'failed', {
      error: 'Model timeout',
      failedTask: 'playbook.move.review',
    });
    await updateVersion(e2e, versionId, {
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Model timeout',
      reviewRun: null,
      threadId: originalRun,
    });

    const retried = await retryMoveBuild(e2e, versionId);

    expect(retried.failedTask).toBe('playbook.move.review');
    expect(retried.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(retried.runId).not.toBe(originalRun);
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'proposed',
      buildStatus: 'building',
      retryCount: 1,
      failedTask: null,
      failedError: null,
      activeRunId: retried.runId,
      threadId: originalRun,
    });
    const retries = jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:retry');
    expect(retries).toHaveLength(1);
    expect(retries[0]!.jobId).toBe(`${retried.runId}-playbook-move-retry-1`);
    expect(retries[0]!.data).toMatchObject({
      runId: retried.runId,
      versionId,
      failedTask: 'playbook.move.review',
      retryCount: 1,
      threadId: originalRun,
    });
    // The retry run's seq-1 queued event is committed and published with its real seq.
    expect(await runStatus(e2e, retried.runId)).toBe('queued');
    expect((await storedEvents(e2e, retried.runId)).map((event) => event.type)).toEqual(['queued']);
  });

  it('[REQ-playbook-011.S2] POST /playbook/versions/{id}/retry on a checklist-exhausted failure answers 409 and enqueues no job', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-retry-exhausted', name: 'Number Lands Retry Exhausted' }),
    );
    const versionId = created.move.versions[0]!.id;
    await seedRun(e2e, 'run_exhausted', 'failed', [{ type: 'queued' }, { type: 'failed' }]);
    await updateVersion(e2e, versionId, {
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Checklist exhausted',
      reviewRun: FAILED_REVIEW,
      activeRunId: 'run_exhausted',
      threadId: 'run_exhausted',
    });

    const refused = await http(e2e).post(`/playbook/versions/${versionId}/retry`).send({});

    expect(refused.status).toBe(409);
    expect(refused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message:
        'Checklist exhausted after review rounds; revise the move with notes instead of retrying',
    });
    expect(jobsOfVersion(await listPlaybookJobs(), versionId)).toEqual([]);
    expect(await readVersion(e2e, versionId)).toMatchObject({
      buildStatus: 'failed',
      retryCount: 0,
      failedTask: 'playbook.move.review',
    });
  });

  it('[REQ-playbook-011.S2] POST /playbook/versions/{id}/retry on an approved, rejected, or non-failed version answers 409 and enqueues nothing', async () => {
    const approved = await createMove(
      e2e,
      moveBody({ key: 'number-lands-retry-approved', name: 'Number Lands Retry Approved' }),
    );
    const approvedVersionId = approved.move.versions[0]!.id;
    await updateVersion(e2e, approvedVersionId, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });
    const approvedRefused = await http(e2e)
      .post(`/playbook/versions/${approvedVersionId}/retry`)
      .send({});
    expect(approvedRefused.status).toBe(409);
    expect(approvedRefused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Only proposed move versions can be retried',
    });

    const rejected = await createMove(
      e2e,
      moveBody({ key: 'number-lands-retry-rejected', name: 'Number Lands Retry Rejected' }),
    );
    const rejectedVersionId = rejected.move.versions[0]!.id;
    await rejectVersion(e2e, rejectedVersionId);
    const rejectedRefused = await http(e2e)
      .post(`/playbook/versions/${rejectedVersionId}/retry`)
      .send({});
    expect(rejectedRefused.status).toBe(409);
    expect(rejectedRefused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Only proposed move versions can be retried',
    });

    // A proposed version that simply is not failed.
    const idle = await createMove(
      e2e,
      moveBody({ key: 'number-lands-retry-idle', name: 'Number Lands Retry Idle' }),
    );
    const idleVersionId = idle.move.versions[0]!.id;
    const idleRefused = await http(e2e).post(`/playbook/versions/${idleVersionId}/retry`).send({});
    expect(idleRefused.status).toBe(409);
    expect(idleRefused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move version is not in a failed state',
    });

    for (const versionId of [approvedVersionId, rejectedVersionId, idleVersionId]) {
      expect(jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:retry')).toEqual(
        [],
      );
    }
  });

  it('[REQ-playbook-011.S2] a retry of an unknown versionId answers 404 NOT_FOUND', async () => {
    const missing = await http(e2e).post('/playbook/versions/mv_missing/retry').send({});
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move version "mv_missing" was not found',
    });
  });

  it('[REQ-playbook-003.S3] POST /playbook/moves/{id}/revise with blank or whitespace notes answers 400 and creates no version or job', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-revise-blank', name: 'Number Lands Revise Blank' }),
    );
    const moveId = created.move.id;

    for (const notes of ['', '   ', '\n\t ']) {
      const refused = await http(e2e).post(`/playbook/moves/${moveId}/revise`).send({ notes });
      expect(refused.status).toBe(400);
      expect(refused.body as OrpcErrorBody).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    }
    expect((await getMove(e2e, moveId)).versions).toHaveLength(1);
    expect((await listPlaybookJobs()).filter((job) => job.data.moveId === moveId)).toEqual([]);
  });

  it('[REQ-playbook-003.S3] POST /playbook/moves/{id}/revise while another version is building answers 409 and creates no version or job', async () => {
    const building = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-revise-blocked',
        name: 'Number Lands Revise Blocked',
        startBuild: true,
      }),
    );
    const moveId = building.move.id;
    const versionId = building.move.versions[0]!.id;

    const refused = await http(e2e)
      .post(`/playbook/moves/${moveId}/revise`)
      .send({ notes: 'Tighten the hold' });

    expect(refused.status).toBe(409);
    expect(refused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'A version of this move is already building',
    });
    expect((await getMove(e2e, moveId)).versions).toHaveLength(1);
    // N3: nothing more was enqueued for this move's only version.
    expect(jobsOfVersion(await listPlaybookJobs(), versionId)).toHaveLength(1);
  });

  it('[REQ-playbook-003.S1] POST /playbook/moves/{id}/revise on an unknown moveId answers 404 NOT_FOUND', async () => {
    const missing = await http(e2e)
      .post('/playbook/moves/move_missing/revise')
      .send({ notes: 'Try again' });
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move "move_missing" was not found',
    });
  });

  it('[REQ-playbook-017.S8] a worker ready write that loses to a concurrent reject leaves the version rejected and records no ready state', async () => {
    const built = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-worker-loses',
        name: 'Number Lands Worker Loses',
        startBuild: true,
      }),
    );
    const versionId = built.move.versions[0]!.id;
    const runId = built.runId!;
    await setRunStatus(e2e, runId, 'running');

    // The owner rejects while the worker's markReadyForApproval is about to write.
    await rejectVersion(e2e, versionId, 'Too busy');
    const written = await applyWorkerReadyWrite(e2e, versionId, runId, PASSED_REVIEW);

    // N1: the compare-and-set updates 0 rows, so the version stays rejected + idle.
    expect(written).toBe(0);
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'rejected',
      buildStatus: 'idle',
      reviewRun: null,
      failedTask: null,
    });
    expect(await runStatus(e2e, runId)).toBe('cancelled');
  });
});
