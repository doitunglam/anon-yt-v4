import type {
  MoveCard,
  MoveDetail,
  MoveVersionDetail,
  ResolveSceneNeedOutput,
} from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http, type OrpcErrorBody } from '../support/channel-api.js';
import {
  countMoves,
  countMovesWithKey,
  createMove,
  getMove,
  insertVersion,
  jobsOfVersion,
  jobsOfVersionKind,
  listMoves,
  listPlaybookJobs,
  moveBody,
  PASSED_REVIEW,
  resolveSceneNeed,
  runStatus,
  storedEvents,
  updateVersion,
} from '../support/playbook-api.js';

/** The card `playbook.listMoves` reports for one move key. */
function cardOf(cards: MoveCard[], key: string): MoveCard | undefined {
  return cards.find((card) => card.key === key);
}

/** The version with one number, as `playbook.getMove` reports it. */
function versionAt(detail: MoveDetail, versionNumber: number): MoveVersionDetail | undefined {
  return detail.versions.find((version) => version.versionNumber === versionNumber);
}

describe('playbook moves HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-playbook-001.S1] POST /playbook/moves registers v1 proposed + idle with no channel, and GET /playbook/moves and GET /playbook/moves/{id} report it', async () => {
    const created = await createMove(e2e, moveBody({ key: 'number-lands', name: 'Number Lands' }));

    // Then: v1 is persisted proposed + idle, and no channel scopes it.
    expect(created.runId).toBeNull();
    expect(created.move).toMatchObject({ key: 'number-lands', name: 'Number Lands' });
    expect(created.move.activeVersionId).toBe(created.move.versions[0]!.id);
    expect(created.move.versions).toHaveLength(1);
    const v1 = created.move.versions[0]!;
    expect(v1).toMatchObject({
      moveId: created.move.id,
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      intent: 'Land one defining figure cleanly on screen.',
      evidenceTypes: ['magnitude'],
      useWhen: 'A single figure carries the beat.',
      avoidWhen: 'Comparing multiple figures.',
      carries: 'graphic',
      family: 'document',
      slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
      variants: ['default', 'compact'],
      beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
      sample: null,
      reviewRun: null,
      notes: null,
      activeRunId: null,
      retryCount: 0,
      failedTask: null,
      failedError: null,
    });
    expect(JSON.stringify(created.move)).not.toContain('channelId');

    // And: the list reports exactly one card for the move's key, at v1, with no channel.
    const list = await listMoves(e2e);
    const cards = list.filter((card) => card.key === 'number-lands');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      moveId: created.move.id,
      versionId: v1.id,
      key: 'number-lands',
      name: 'Number Lands',
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      evidenceTypes: ['magnitude'],
      variants: ['default', 'compact'],
      failedTask: null,
    });
    expect(JSON.stringify(list)).not.toContain('channelId');

    // And: the detail carries the same v1, once.
    const detail = await getMove(e2e, created.move.id);
    expect(detail).toEqual(created.move);
    expect(detail.versions.map((version) => version.id)).toEqual([v1.id]);
    expect(JSON.stringify(detail)).not.toContain('channelId');

    // POST with startBuild: true persists building + an active queued run and enqueues one start.
    const building = await createMove(
      e2e,
      moveBody({ key: 'number-lands-built', name: 'Number Lands Built', startBuild: true }),
    );

    expect(building.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(building.move.versions[0]).toMatchObject({
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'building',
      activeRunId: building.runId,
    });
    const startJobs = jobsOfVersionKind(
      await listPlaybookJobs(),
      building.move.versions[0]!.id,
      'playbook-move:start',
    );
    expect(startJobs).toHaveLength(1);
    expect(startJobs[0]!.jobId).toBe(`${building.runId}-playbook-move-start`);
    expect(startJobs[0]!.data).toMatchObject({
      runId: building.runId,
      moveId: building.move.id,
      versionId: building.move.versions[0]!.id,
      key: 'number-lands-built',
      name: 'Number Lands Built',
      versionNumber: 1,
      mode: 'create',
    });

    // GET /playbook/moves answers the cards sorted alphabetically by name (test-plan 1.1), so two
    // moves created in the opposite order to their names must come back by name, not by creation.
    // "Zeta Figure" is created before "Alpha Figure" on purpose.
    await createMove(e2e, moveBody({ key: 'zeta-figure', name: 'Zeta Figure' }));
    await createMove(e2e, moveBody({ key: 'alpha-figure', name: 'Alpha Figure' }));

    const names = (await listMoves(e2e)).map((card) => card.name);
    expect(names.length).toBeGreaterThanOrEqual(4);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names.indexOf('Alpha Figure')).toBeLessThan(names.indexOf('Zeta Figure'));
    expect(names.indexOf('Number Lands')).toBeLessThan(names.indexOf('Number Lands Built'));
  });

  it('[REQ-playbook-001.S2] GET /playbook/moves prefers the highest approved version, omits rejected-only moves, and GET /playbook/moves/{id} returns every version newest first', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-ranked', name: 'Number Lands Ranked' }),
    );
    const moveId = created.move.id;
    const v1Id = created.move.versions[0]!.id;

    // v1 approved, v2 proposed, v3 rejected: v1 is the active card.
    await updateVersion(e2e, v1Id, { status: 'approved', buildStatus: 'ready' });
    await insertVersion(e2e, {
      id: 'mv_ranked_v2',
      moveId,
      versionNumber: 2,
      intent: 'A second pass.',
      status: 'proposed',
      buildStatus: 'idle',
    });
    await insertVersion(e2e, {
      id: 'mv_ranked_v3',
      moveId,
      versionNumber: 3,
      intent: 'A third pass.',
      status: 'rejected',
      buildStatus: 'idle',
    });

    // A second move whose only version is rejected never appears.
    const rejectedOnly = await createMove(
      e2e,
      moveBody({ key: 'headline-stack', name: 'Headline Stack' }),
    );
    await updateVersion(e2e, rejectedOnly.move.versions[0]!.id, {
      status: 'rejected',
      buildStatus: 'idle',
    });

    const cards = await listMoves(e2e);

    const ranked = cards.filter((card) => card.key === 'number-lands-ranked');
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ versionId: v1Id, versionNumber: 1, status: 'approved' });
    // N2: the rejected-only move is never an active card, even though its row still exists.
    expect(cardOf(cards, 'headline-stack')).toBeUndefined();
    expect(await countMovesWithKey(e2e, 'headline-stack')).toBe(1);

    // And the cards stay sorted alphabetically by name once some moves are filtered out (001.S1).
    const names = cards.map((card) => card.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).not.toContain('Headline Stack');

    // Then: the detail returns all three versions ordered v3, v2, v1.
    const detail = await getMove(e2e, moveId);
    expect(detail.versions.map((version) => version.versionNumber)).toEqual([3, 2, 1]);
    expect(versionAt(detail, 3)).toMatchObject({ status: 'rejected' });
    expect(versionAt(detail, 2)).toMatchObject({ status: 'proposed' });
    expect(versionAt(detail, 1)).toMatchObject({ status: 'approved' });
    expect(detail.activeVersionId).toBe(v1Id);
  });

  it('[REQ-playbook-001.S3] POST /playbook/moves with an existing key answers 409 CONFLICT and creates no second row', async () => {
    await createMove(e2e, moveBody({ key: 'number-lands-dupe', name: 'Number Lands Dupe' }));
    const movesBefore = await countMoves(e2e);

    const conflict = await http(e2e)
      .post('/playbook/moves')
      .send(moveBody({ key: 'number-lands-dupe', name: 'Another Name' }));

    expect(conflict.status).toBe(409);
    expect(conflict.headers['content-type']).toMatch(/^application\/json/);
    expect(conflict.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Move with key "number-lands-dupe" already exists',
    });
    // N3: no second move row (and so no second v1 row) was created.
    expect(await countMoves(e2e)).toBe(movesBefore);
    expect(await countMovesWithKey(e2e, 'number-lands-dupe')).toBe(1);
  });

  it('[REQ-playbook-002.S2] POST /playbook/moves rejects an invalid timing token, duplicate slot or beat names, empty arrays, and digits in the name with 400 and creates nothing', async () => {
    const movesBefore = await countMoves(e2e);
    const cases: Array<{
      label: string;
      body: Record<string, unknown>;
      path: Array<string | number>;
    }> = [
      {
        label: 'numeric timing string',
        body: moveBody({
          key: 'invalid-timing',
          beats: [{ name: 'land', anchor: 'number-spoken', timing: '0.5s', holdSec: 1.5 } as never],
        }),
        path: ['beats', 0, 'timing'],
      },
      {
        label: 'duplicate slot names',
        body: moveBody({
          key: 'duplicate-slots',
          slots: [
            { name: 'headline', material: 'phrase', maxChars: 40, required: true },
            { name: 'headline', material: 'figure', maxChars: 10, required: false },
          ],
        }),
        path: ['slots', 1, 'name'],
      },
      {
        label: 'duplicate beat names',
        body: moveBody({
          key: 'duplicate-beats',
          beats: [
            { name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 },
            { name: 'land', anchor: 'none', timing: 'fast', holdSec: 1 },
          ],
        }),
        path: ['beats', 1, 'name'],
      },
      {
        label: 'empty evidenceTypes',
        body: moveBody({ key: 'empty-evidence', evidenceTypes: [] }),
        path: ['evidenceTypes'],
      },
      {
        label: 'empty variants',
        body: moveBody({ key: 'empty-variants', variants: [] }),
        path: ['variants'],
      },
      { label: 'empty beats', body: moveBody({ key: 'empty-beats', beats: [] }), path: ['beats'] },
      {
        label: 'digits in the name',
        body: moveBody({ key: 'digits-name', name: 'Q4 Revenue 2024' }),
        path: ['name'],
      },
      {
        label: 'holdSec above 30',
        body: moveBody({
          key: 'hold-too-long',
          beats: [{ name: 'land', anchor: 'number-spoken', timing: 'slow', holdSec: 31 }],
        }),
        path: ['beats', 0, 'holdSec'],
      },
      {
        label: 'zero holdSec',
        body: moveBody({
          key: 'hold-zero',
          beats: [{ name: 'land', anchor: 'number-spoken', timing: 'slow', holdSec: 0 }],
        }),
        path: ['beats', 0, 'holdSec'],
      },
    ];

    for (const testCase of cases) {
      const rejected = await http(e2e).post('/playbook/moves').send(testCase.body);

      expect(rejected.status, testCase.label).toBe(400);
      const body = rejected.body as OrpcErrorBody;
      expect(body, testCase.label).toMatchObject({
        code: 'BAD_REQUEST',
        status: 400,
        message: 'Input validation failed',
      });
      expect(
        body.data?.issues?.map((issue) => issue.path),
        testCase.label,
      ).toContainEqual(testCase.path);
      // N1/N2/N3: nothing was written for any of them.
      expect(await countMoves(e2e), testCase.label).toBe(movesBefore);
    }
  });

  it('[REQ-playbook-001.S4] GET /playbook/moves/{id} answers 404 NOT_FOUND for an unknown moveId', async () => {
    const missing = await http(e2e).get('/playbook/moves/move_missing');

    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move "move_missing" was not found',
    });
  });

  it('[REQ-playbook-005.S1] POST /playbook/resolve-scene-need pulls the approved matching move over a proposed one, excludes the rejected-only move, and creates nothing', async () => {
    // A proposed move and an approved move both match; a rejected-only move must never be pulled.
    const proposed = await createMove(
      e2e,
      moveBody({ key: 'number-lands-proposed', name: 'Number Lands Proposed' }),
    );
    const approved = await createMove(
      e2e,
      moveBody({ key: 'number-lands-approved', name: 'Number Lands Approved' }),
    );
    await updateVersion(e2e, approved.move.versions[0]!.id, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });
    const rejected = await createMove(
      e2e,
      moveBody({ key: 'number-lands-rejected', name: 'Number Lands Rejected' }),
    );
    await updateVersion(e2e, rejected.move.versions[0]!.id, {
      status: 'rejected',
      buildStatus: 'idle',
    });

    const movesBefore = await countMoves(e2e);
    const keysBefore = new Set((await listMoves(e2e)).map((card) => card.key));

    const resolved = await resolveSceneNeed(e2e, {
      intent: 'Land one defining figure cleanly on screen.',
      feel: 'impact',
      evidence: 'magnitude',
      materialKinds: ['figure', 'phrase'],
    });

    expect(resolved.outcome).toBe('pulled');
    const pulled = resolved as Extract<ResolveSceneNeedOutput, { outcome: 'pulled' }>;
    expect(pulled.matchedMove).toMatchObject({
      moveId: approved.move.id,
      key: 'number-lands-approved',
      status: 'approved',
    });
    expect(pulled.matchedVersionId).toBe(approved.move.versions[0]!.id);
    expect(pulled.suggestedVariant).toBe('default');
    // N2: the rejected move is absent from the candidates.
    expect(pulled.candidates.map((card) => card.key)).not.toContain('number-lands-rejected');
    expect(pulled.candidates.map((card) => card.key)).toContain('number-lands-approved');
    expect(pulled.candidates.map((card) => card.key)).toContain('number-lands-proposed');
    // N1: no move was created, and no job was enqueued for any of these three versions.
    expect(await countMoves(e2e)).toBe(movesBefore);
    const keysAfter = new Set((await listMoves(e2e)).map((card) => card.key));
    expect([...keysAfter].sort()).toEqual([...keysBefore].sort());
    const jobs = await listPlaybookJobs();
    for (const versionId of [
      proposed.move.versions[0]!.id,
      approved.move.versions[0]!.id,
      rejected.move.versions[0]!.id,
    ]) {
      expect(jobsOfVersion(jobs, versionId)).toEqual([]);
    }
    expect(proposed.move.versions[0]!.status).toBe('proposed');
  });

  it('[REQ-playbook-006.S1] POST /playbook/resolve-scene-need creates a general proposed + building move when unmatched and enqueues playbook-move:start', async () => {
    const movesBefore = await countMoves(e2e);

    const resolved = await resolveSceneNeed(e2e, {
      intent: 'Show how cash flows through subsidiaries in 2024 for Acme Corp',
      feel: 'clarity',
      evidence: 'mechanism',
      materialKinds: ['series', 'phrase'],
    });

    expect(resolved.outcome).toBe('created');
    const created = resolved as Extract<ResolveSceneNeedOutput, { outcome: 'created' }>;
    expect(created.runId).toMatch(/^[0-9a-f-]{36}$/);
    // N1: the derived name and key carry no digits.
    expect(created.move.name).not.toMatch(/\d/);
    expect(created.move.key).not.toMatch(/\d/);
    expect(created.move.name).toMatch(/^[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*$/);
    expect(created.move.key).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
    expect(created.move.versions.map((version) => version.versionNumber)).toEqual([1]);
    expect(created.version).toMatchObject({
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'building',
      activeRunId: created.runId,
      evidenceTypes: ['mechanism'],
      sample: null,
      reviewRun: null,
    });
    expect(created.version.id).toBe(created.move.versions[0]!.id);
    // And: one playbook-move:start job carries the new run and version.
    const jobs = jobsOfVersionKind(
      await listPlaybookJobs(),
      created.version.id,
      'playbook-move:start',
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.jobId).toBe(`${created.runId}-playbook-move-start`);
    expect(jobs[0]!.data).toMatchObject({
      runId: created.runId,
      moveId: created.move.id,
      versionId: created.version.id,
      versionNumber: 1,
      mode: 'create',
    });
    expect(
      (await listPlaybookJobs()).filter((job) => job.data.versionId === created.version.id),
    ).toHaveLength(1);
    expect(await countMoves(e2e)).toBe(movesBefore + 1);
    // The run row and its seq-1 queued event exist with the scene need's start input.
    expect(await runStatus(e2e, created.runId)).toBe('queued');
    const events = await storedEvents(e2e, created.runId);
    expect(events.map((event) => event.type)).toEqual(['queued']);
  });
});
