import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http, type OrpcErrorBody } from '../support/channel-api.js';
import {
  appendRunEvent,
  countMovesWithKey,
  countVersions,
  createMove,
  jobsOfVersion,
  insertVersion,
  jobsOfVersionKind,
  listMoveUses,
  listPlaybookJobs,
  moveBody,
  PASSED_REVIEW,
  readVersion,
  requireVersion,
  reviseMove,
  runStatus,
  seedRun,
  setRunStatus,
  storedEvents,
  updateVersion,
} from '../support/playbook-api.js';

describe('playbook concurrent owner actions over HTTP', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-playbook-017.S1] two concurrent POST /playbook/moves with the same key create one move and the loser answers CONFLICT, never a raw unique violation', async () => {
    const key = 'number-lands-same-key';
    const body = moveBody({ key, name: 'Number Lands Same Key', startBuild: true });

    const [a, b] = await Promise.all([
      http(e2e).post('/playbook/moves').send(body),
      http(e2e).post('/playbook/moves').send(body),
    ]);

    // N1: the loser receives CONFLICT, never a 500 from the raw Postgres unique violation.
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');
    expect((loser.body as OrpcErrorBody).message).toBe(`Move with key "${key}" already exists`);
    // N3: exactly one move row and one v1 row exist, with one start job.
    expect(await countMovesWithKey(e2e, key)).toBe(1);
    const created = winner.body as { move: { id: string; versions: Array<{ id: string }> } };
    expect(await countVersions(e2e, created.move.id)).toBe(1);
    expect(
      jobsOfVersionKind(
        await listPlaybookJobs(),
        created.move.versions[0]!.id,
        'playbook-move:start',
      ),
    ).toHaveLength(1);
  });

  it('[REQ-playbook-017.S2] two concurrent POST /playbook/moves/{id}/revise on one move create one v2 and the loser answers CONFLICT', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-one-revise', name: 'Number Lands One Revise' }),
    );
    const moveId = created.move.id;
    await updateVersion(e2e, created.move.versions[0]!.id, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });

    const [a, b] = await Promise.all([
      http(e2e).post(`/playbook/moves/${moveId}/revise`).send({ notes: 'Revision A' }),
      http(e2e).post(`/playbook/moves/${moveId}/revise`).send({ notes: 'Revision B' }),
    ]);

    // N1: the loser gets CONFLICT, never a raw violation on (move_id, version_number).
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');

    // N3: exactly one v2 row, and one start job for it (the revise enqueues exactly one).
    const detail = (await http(e2e).get(`/playbook/moves/${moveId}`).expect(200)).body as {
      versions: Array<{ id: string; versionNumber: number }>;
    };
    expect(detail.versions.map((version) => version.versionNumber)).toEqual([2, 1]);
    const v2Id = detail.versions[0]!.id;
    const startJobs = jobsOfVersionKind(await listPlaybookJobs(), v2Id, 'playbook-move:start');
    expect(startJobs).toHaveLength(1);
    expect((await requireVersion(e2e, v2Id)).buildStatus).toBe('building');
  });

  it('[REQ-playbook-017.S3] two concurrent approves of one paused ready version enqueue exactly one resume and the loser answers CONFLICT', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-one-approve',
        name: 'Number Lands One Approve',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const runId = created.runId!;
    await setRunStatus(e2e, runId, 'awaiting_approval');
    await updateVersion(e2e, versionId, { buildStatus: 'ready', reviewRun: PASSED_REVIEW });

    const [a, b] = await Promise.all([
      http(e2e).post(`/playbook/versions/${versionId}/approve`).send({ note: 'A' }),
      http(e2e).post(`/playbook/versions/${versionId}/approve`).send({ note: 'B' }),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');
    // N2: one resume job for the paused run, never a second.
    const resumes = jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:resume');
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.jobId).toBe(`${runId}-playbook-move-resume`);
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'proposed',
      buildStatus: 'building',
    });
  });

  it('[REQ-playbook-017.S5] two concurrent builds, and two concurrent retries, each enqueue one job and answer the loser CONFLICT', async () => {
    // Two builds of one idle version.
    const idle = await createMove(
      e2e,
      moveBody({ key: 'number-lands-one-build', name: 'Number Lands One Build' }),
    );
    const idleVersionId = idle.move.versions[0]!.id;
    const [buildA, buildB] = await Promise.all([
      http(e2e).post(`/playbook/versions/${idleVersionId}/build`).send({}),
      http(e2e).post(`/playbook/versions/${idleVersionId}/build`).send({}),
    ]);
    expect([buildA.status, buildB.status].sort()).toEqual([200, 409]);
    expect(((buildA.status === 409 ? buildA : buildB).body as OrpcErrorBody).code).toBe('CONFLICT');
    const idleJobs = jobsOfVersionKind(
      await listPlaybookJobs(),
      idleVersionId,
      'playbook-move:start',
    );
    expect(idleJobs).toHaveLength(1);
    expect(idleJobs[0]!.jobId).toBe(
      `${(buildA.status === 200 ? buildA : buildB).body.runId as string}-playbook-move-start`,
    );
    const idleRuns = await e2e.database.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM runs WHERE prompt = $1',
      [`playbook-move:${idle.move.id}:v1`],
    );
    expect(idleRuns.rows[0]!.n).toBe(1);

    // Two retries of one failed version.
    const failed = await createMove(
      e2e,
      moveBody({ key: 'number-lands-one-retry', name: 'Number Lands One Retry', startBuild: true }),
    );
    const failedVersionId = failed.move.versions[0]!.id;
    await setRunStatus(e2e, failed.runId!, 'failed');
    await updateVersion(e2e, failedVersionId, {
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Model timeout',
    });

    const [retryA, retryB] = await Promise.all([
      http(e2e).post(`/playbook/versions/${failedVersionId}/retry`).send({}),
      http(e2e).post(`/playbook/versions/${failedVersionId}/retry`).send({}),
    ]);
    expect([retryA.status, retryB.status].sort()).toEqual([200, 409]);
    expect(((retryA.status === 409 ? retryA : retryB).body as OrpcErrorBody).code).toBe('CONFLICT');
    const retries = jobsOfVersionKind(
      await listPlaybookJobs(),
      failedVersionId,
      'playbook-move:retry',
    );
    expect(retries).toHaveLength(1);
    expect(await readVersion(e2e, failedVersionId)).toMatchObject({
      buildStatus: 'building',
      retryCount: 1,
      threadId: failed.runId,
    });
  });

  it('[REQ-playbook-017.S8] a reject racing a running build step leaves the version rejected + idle, cancels the run, and survives the in-flight worker write', async () => {
    const built = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-reject-racing',
        name: 'Number Lands Reject Racing',
        startBuild: true,
      }),
    );
    const versionId = built.move.versions[0]!.id;
    const runId = built.runId!;
    await setRunStatus(e2e, runId, 'running');
    await appendRunEvent(e2e, runId, 'running');

    // The owner rejects while the worker is mid-step; a stale second reject races it.
    // Neither note may contain the other: `loserNote` is checked with `not.toContain` below, so an
    // overlapping pair would fail whenever the second request won the race (a flake, not a bug).
    const reasons = ['Stop build: tab A', 'Halt the build: tab B'] as const;
    const [first, second] = await Promise.all([
      http(e2e).post(`/playbook/versions/${versionId}/reject`).send({ note: reasons[0] }),
      http(e2e).post(`/playbook/versions/${versionId}/reject`).send({ note: reasons[1] }),
    ]);

    // M2: exactly one reject commits; the other is a CONFLICT (never a second cancellation). Both
    // orders are legal, so the winner is whichever answers 200 and its own note is the one stored.
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const winner = first.status === 200 ? first : second;
    const loser = first.status === 409 ? first : second;
    const winnerNote = (winner.body as { version: { notes: string } }).version.notes;
    expect(reasons).toContain(winnerNote);
    const loserNote = winnerNote === reasons[0] ? reasons[1] : reasons[0];
    // The loser lost either the pre-check (already rejected) or the row lock (no longer proposed),
    // and each of those is the documented CONFLICT for this version state.
    expect(loser.body as OrpcErrorBody).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect([
      'Move version is already rejected',
      'Only proposed move versions can be rejected',
    ]).toContain((loser.body as OrpcErrorBody).message);

    // Then: the version is rejected + idle and the running run is cancelled in the same transaction.
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'rejected',
      buildStatus: 'idle',
      notes: winnerNote,
      failedTask: null,
      failedError: null,
    });
    expect(await runStatus(e2e, runId)).toBe('cancelled');
    const events = await storedEvents(e2e, runId);
    expect(events.map((event) => event.type)).toEqual(['queued', 'running', 'cancelled']);
    // Exactly one reason is stored — the winner's — and never a blend of the two race entries.
    expect(events[events.length - 1]!.payload).toMatchObject({ reason: winnerNote });
    expect(JSON.stringify(events[events.length - 1]!.payload)).not.toContain(loserNote);

    // The in-flight worker step finishes afterwards and its compare-and-set write loses, so the
    // version is NEVER flipped back to proposed + ready (REQ-playbook-016 N1).
    const written = await e2e.database.pool.query(
      `UPDATE playbook_move_versions
       SET build_status = 'ready', review_run = $3::jsonb
       WHERE id = $1 AND active_run_id = $2 AND status = 'proposed' AND build_status = 'building'`,
      [versionId, runId, JSON.stringify(PASSED_REVIEW)],
    );
    expect(written.rowCount).toBe(0);
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'rejected',
      buildStatus: 'idle',
      reviewRun: null,
    });
    expect((await storedEvents(e2e, runId)).map((event) => event.type)).not.toContain(
      'awaiting_approval',
    );
  });

  it('[REQ-playbook-017.S4] an approve racing a reject on one paused version never leaves an approved or paused version behind', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-approve-vs-reject',
        name: 'Number Lands Approve Vs Reject',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const runId = created.runId!;
    await setRunStatus(e2e, runId, 'awaiting_approval');
    await updateVersion(e2e, versionId, { buildStatus: 'ready', reviewRun: PASSED_REVIEW });

    const [approved, rejected] = await Promise.all([
      http(e2e).post(`/playbook/versions/${versionId}/approve`).send({ note: 'Ship it' }),
      http(e2e).post(`/playbook/versions/${versionId}/reject`).send({ note: 'Not yet' }),
    ]);

    // Both actions may legitimately commit (reject is allowed on the approving state); neither is
    // ever a raw error, and the version never ends approved or paused.
    expect(
      [approved.status, rejected.status].every((status) => status === 200 || status === 409),
    ).toBe(true);
    const stored = await readVersion(e2e, versionId);
    expect(stored?.status).not.toBe('approved');
    expect(stored).toMatchObject({ status: 'rejected', buildStatus: 'idle' });
    // M2: the reject cancelled the paused run and left a terminal cancelled event.
    expect(await runStatus(e2e, runId)).toBe('cancelled');
    const events = await storedEvents(e2e, runId);
    expect(events[events.length - 1]!.type).toBe('cancelled');
    // N2: the stale resume job is never honoured — the version it targets is rejected.
    expect(stored?.activeRunId).toBe(runId);
  });

  it('[REQ-playbook-017.S2] a revise racing a build leaves one version building and never a second start job', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-revise-vs-build', name: 'Number Lands Revise Vs Build' }),
    );
    const moveId = created.move.id;
    const versionId = created.move.versions[0]!.id;

    const [build, revise] = await Promise.all([
      http(e2e).post(`/playbook/versions/${versionId}/build`).send({}),
      http(e2e).post(`/playbook/moves/${moveId}/revise`).send({ notes: 'Race the build' }),
    ]);

    // Whichever commits first, the other is refused: never two building versions of one move.
    expect([build.status, revise.status].sort()).toEqual([200, 409]);
    const refused = build.status === 409 ? build : revise;
    expect((refused.body as OrpcErrorBody).code).toBe('CONFLICT');
    const building = await e2e.database.pool.query<{
      id: string;
      version_number: number;
    }>(
      `SELECT id, version_number FROM playbook_move_versions
       WHERE move_id = $1 AND build_status = 'building'`,
      [moveId],
    );
    // N6/N3: exactly one version of the move is building, with exactly one start job for it.
    expect(building.rows).toHaveLength(1);
    const winnerId = building.rows[0]!.id;
    if (revise.status === 200) {
      // The revise won: its v2 is the building one, and it is the only version carrying a job.
      expect(building.rows[0]!.version_number).toBe(2);
      expect(
        jobsOfVersionKind(await listPlaybookJobs(), winnerId, 'playbook-move:start'),
      ).toHaveLength(1);
      expect(
        jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:start'),
      ).toHaveLength(0);
    } else {
      // The build won: v1 is building and the refused revise created no version at all.
      expect(building.rows[0]!.version_number).toBe(1);
      expect(await countVersions(e2e, moveId)).toBe(1);
      expect(
        jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:start'),
      ).toHaveLength(1);
    }
  });

  it('[REQ-playbook-017.S6] a move use against a version rejected first answers CONFLICT and persists no row', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-use-vs-reject', name: 'Number Lands Use Vs Reject' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, { buildStatus: 'ready', reviewRun: PASSED_REVIEW });
    await http(e2e)
      .post(`/playbook/versions/${versionId}/reject`)
      .send({ note: 'Not yet' })
      .expect(200);

    const use = await http(e2e)
      .post('/playbook/uses')
      .send({
        moveVersionId: versionId,
        cutRef: 'cut_01',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '18', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 1 }],
      });

    // N5: a use never lands on a rejected version, so the lock-protected write is refused.
    expect(use.status).toBe(409);
    expect(use.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Cannot create a move use for a rejected move version',
    });
    expect(await listMoveUses(e2e, versionId)).toEqual([]);
    const rows = await e2e.database.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM playbook_move_uses WHERE move_version_id = $1',
      [versionId],
    );
    expect(rows.rows[0]!.n).toBe(0);
  });

  it('[REQ-playbook-017.S9] two concurrent builds of different idle versions of one move never both enter building', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-two-idle', name: 'Number Lands Two Idle' }),
    );
    const moveId = created.move.id;
    await updateVersion(e2e, created.move.versions[0]!.id, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });
    // v2 and v3 both idle + proposed on the same move, so two builds can race with neither being
    // the approved version the move already carries.
    const revised = await reviseMove(e2e, moveId, 'Second version');
    const v2Id = revised.version.id;
    await setRunStatus(e2e, revised.runId, 'failed');
    await updateVersion(e2e, v2Id, { buildStatus: 'idle', activeRunId: null, threadId: null });
    // v3 carries a valid spec, so whichever version wins the race answers a schema-valid detail.
    await insertVersion(e2e, {
      id: 'mv_two_idle_v3',
      moveId,
      versionNumber: 3,
      intent: 'A third pass.',
      status: 'proposed',
      buildStatus: 'idle',
    });
    const v3Id = 'mv_two_idle_v3';
    // The start jobs each version already carries before the race (v2's revise job).
    const jobsBefore = (await listPlaybookJobs()).filter((job) => job.data.moveId === moveId);

    const [v2Build, v3Build] = await Promise.all([
      http(e2e).post(`/playbook/versions/${v2Id}/build`).send({}),
      http(e2e).post(`/playbook/versions/${v3Id}/build`).send({}),
    ]);

    // N6: at most one version of the move may be building — one builds, the other conflicts.
    expect([v2Build.status, v3Build.status].sort()).toEqual([200, 409]);
    expect(((v2Build.status === 409 ? v2Build : v3Build).body as OrpcErrorBody).code).toBe(
      'CONFLICT',
    );
    const building = await e2e.database.pool.query<{ id: string }>(
      `SELECT id FROM playbook_move_versions WHERE move_id = $1 AND build_status = 'building'`,
      [moveId],
    );
    expect(building.rows).toHaveLength(1);
    const winnerId = building.rows[0]!.id;
    expect([v2Id, v3Id]).toContain(winnerId);
    const winnerRunId = (v2Build.status === 200 ? v2Build : v3Build).body.runId as string;
    const winnerJobs = jobsOfVersionKind(await listPlaybookJobs(), winnerId, 'playbook-move:start');
    expect(
      winnerJobs.filter((job) => job.jobId === `${winnerRunId}-playbook-move-start`),
    ).toHaveLength(1);
    // N3: the race added exactly one job — the winner's build — and left the loser idle.
    const loserId = winnerId === v2Id ? v3Id : v2Id;
    const jobsAfter = (await listPlaybookJobs()).filter((job) => job.data.moveId === moveId);
    expect(jobsAfter).toHaveLength(jobsBefore.length + 1);
    expect(
      jobsOfVersionKind(jobsAfter, loserId, 'playbook-move:start').filter(
        (job) => !jobsBefore.some((earlier) => earlier.jobId === job.jobId),
      ),
    ).toHaveLength(0);
    expect((await requireVersion(e2e, loserId)).buildStatus).toBe('idle');
  });

  it('[REQ-playbook-003.S5] a committed build enqueues exactly one deterministic start job and a second build of it enqueues nothing more', async () => {
    const built = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-enqueue-once',
        name: 'Number Lands Enqueue Once',
        startBuild: true,
      }),
    );
    const versionId = built.move.versions[0]!.id;
    const runId = built.runId!;

    // M3: the committed run stays building, its queued event is stored, and its job carries the
    // deterministic id so a double-click can never duplicate it.
    const jobs = jobsOfVersion(await listPlaybookJobs(), versionId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.jobId).toBe(`${runId}-playbook-move-start`);
    expect(await readVersion(e2e, versionId)).toMatchObject({
      buildStatus: 'building',
      activeRunId: runId,
      failedTask: null,
    });
    expect(await runStatus(e2e, runId)).toBe('queued');
    expect((await storedEvents(e2e, runId)).map((event) => event.type)).toEqual(['queued']);

    // N3: a second build of the same building version is refused and enqueues nothing more.
    const refused = await http(e2e).post(`/playbook/versions/${versionId}/build`).send({});
    expect(refused.status).toBe(409);
    expect(jobsOfVersion(await listPlaybookJobs(), versionId)).toHaveLength(1);
    expect((await storedEvents(e2e, runId)).map((event) => event.type)).toEqual(['queued']);
  });

  it('[REQ-playbook-017.S8][REQ-playbook-009.S1] a reject committed before the worker writes keeps a paused build rejected, and no late approve revives it', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-reject-then-ready', name: 'Number Lands Reject Then Ready' }),
    );
    const versionId = created.move.versions[0]!.id;
    await seedRun(e2e, 'run_paused_before_reject', 'awaiting_approval', [
      { type: 'queued' },
      { type: 'running' },
      { type: 'awaiting_approval', payload: { prompt: 'Approve?' } },
    ]);
    await updateVersion(e2e, versionId, {
      buildStatus: 'ready',
      activeRunId: 'run_paused_before_reject',
      threadId: 'run_paused_before_reject',
      reviewRun: PASSED_REVIEW,
    });

    const rejected = await http(e2e)
      .post(`/playbook/versions/${versionId}/reject`)
      .send({ note: 'Not now' })
      .expect(200);
    expect(rejected.body).toMatchObject({ version: { status: 'rejected', buildStatus: 'idle' } });

    // The paused run is closed, and no late approve can revive the version or enqueue a resume.
    expect(await runStatus(e2e, 'run_paused_before_reject')).toBe('cancelled');
    const lateApprove = await http(e2e).post(`/playbook/versions/${versionId}/approve`).send({});
    expect(lateApprove.status).toBe(409);
    expect((lateApprove.body as OrpcErrorBody).code).toBe('CONFLICT');
    expect(jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:resume')).toEqual(
      [],
    );
    expect(await readVersion(e2e, versionId)).toMatchObject({
      status: 'rejected',
      buildStatus: 'idle',
    });
  });
});
