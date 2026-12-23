import type { MoveVersionDetail } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http, type OrpcErrorBody } from '../support/channel-api.js';
import {
  countMovesWithKey,
  createMove,
  listMoves,
  listMoveUses,
  listPlaybookJobs,
  moveBody,
  PASSED_REVIEW,
  rejectVersion,
  reviseMove,
  setRunStatus,
  updateVersion,
} from '../support/playbook-api.js';

describe('playbook move uses HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-playbook-004.S3] POST /playbook/uses and POST /playbook/resolve-scene-need reject payloads that fail their contract schema with 400', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-contract', name: 'Number Lands Contract' }),
    );
    const v1Id = created.move.versions[0]!.id;
    await updateVersion(e2e, v1Id, { status: 'approved', buildStatus: 'ready' });

    // MoveUse: an evidence-free/blank cutRef and a negative wordIndex both fail validation.
    const blankCut = await http(e2e)
      .post('/playbook/uses')
      .send({
        moveVersionId: v1Id,
        cutRef: '   ',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '42', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 0 }],
      });
    expect(blankCut.status).toBe(400);
    expect(blankCut.body as OrpcErrorBody).toMatchObject({ code: 'BAD_REQUEST', status: 400 });

    const negativeWord = await http(e2e)
      .post('/playbook/uses')
      .send({
        moveVersionId: v1Id,
        cutRef: 'cut_01',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '42', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: -1 }],
      });
    expect(negativeWord.status).toBe(400);
    expect(negativeWord.body as OrpcErrorBody).toMatchObject({ code: 'BAD_REQUEST', status: 400 });

    // SceneNeed: an unknown evidence enum, a blank feel, an empty material list and a blank
    // intent all fail validation (test-plan 1.4, REQ-playbook-004.S3).
    const sceneNeedCases: Array<{
      label: string;
      body: Record<string, unknown>;
      path: Array<string | number>;
    }> = [
      {
        label: 'unknown evidence',
        body: {
          intent: 'Land a figure',
          feel: 'impact',
          evidence: 'nope',
          materialKinds: ['figure'],
        },
        path: ['evidence'],
      },
      {
        label: 'blank feel',
        body: {
          intent: 'Land a figure',
          feel: '   ',
          evidence: 'magnitude',
          materialKinds: ['figure'],
        },
        path: ['feel'],
      },
      {
        label: 'empty materialKinds',
        body: { intent: 'Land a figure', feel: 'impact', evidence: 'magnitude', materialKinds: [] },
        path: ['materialKinds'],
      },
      {
        label: 'blank intent',
        body: { intent: '   ', feel: 'impact', evidence: 'magnitude', materialKinds: ['figure'] },
        path: ['intent'],
      },
      {
        label: 'missing intent',
        body: { feel: 'impact', evidence: 'magnitude', materialKinds: ['figure'] },
        path: ['intent'],
      },
    ];

    const versionsBefore = await e2e.database.pool
      .query<{ n: number }>(
        'SELECT count(*)::int AS n FROM playbook_move_versions WHERE move_id = $1',
        [created.move.id],
      )
      .then((result) => result.rows[0]!.n);

    for (const testCase of sceneNeedCases) {
      const rejected = await http(e2e).post('/playbook/resolve-scene-need').send(testCase.body);

      expect(rejected.status, testCase.label).toBe(400);
      expect(rejected.headers['content-type'], testCase.label).toMatch(/^application\/json/);
      const body = rejected.body as OrpcErrorBody;
      // Every refusal carries the same envelope: a BAD_REQUEST naming the failing input paths.
      expect(body, testCase.label).toMatchObject({
        code: 'BAD_REQUEST',
        status: 400,
        message: 'Input validation failed',
      });
      expect(
        body.data?.issues?.map((issue) => issue.path),
        testCase.label,
      ).toContainEqual(testCase.path);
      expect(
        body.data?.issues?.every((issue) => issue.message.length > 0),
        testCase.label,
      ).toBe(true);
    }

    // N1: nothing was created for any of them. Every refused need keeps its own attempt out of the
    // tables: no move was derived from the refused intents, the fixture move still has its one
    // version, and no job names it.
    const movesAfter = await listMoves(e2e);
    expect(movesAfter.map((card) => card.key)).not.toContain('land-figure');
    expect(await countMovesWithKey(e2e, 'number-lands-contract')).toBe(1);
    expect(await countMovesWithKey(e2e, 'land-figure')).toBe(0);
    expect(
      await e2e.database.pool
        .query<{ n: number }>(
          'SELECT count(*)::int AS n FROM playbook_move_versions WHERE move_id = $1',
          [created.move.id],
        )
        .then((result) => result.rows[0]!.n),
    ).toBe(versionsBefore);
    expect(
      (await listPlaybookJobs()).filter((job) => job.data.moveId === created.move.id),
    ).toHaveLength(0);
  });

  it('[REQ-playbook-004.S1] a move use recorded on v1 stays pinned to v1 after POST /playbook/moves/{id}/revise creates v2', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-uses-pinned', name: 'Number Lands Uses Pinned' }),
    );
    const moveId = created.move.id;
    const v1Id = created.move.versions[0]!.id;
    await updateVersion(e2e, v1Id, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });

    const recorded = await http(e2e)
      .post('/playbook/uses')
      .send({
        moveVersionId: v1Id,
        cutRef: 'cut_01',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '18', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 1 }],
      })
      .expect(200);
    expect(recorded.body).toMatchObject({
      moveVersionId: v1Id,
      cutRef: 'cut_01',
      episodeId: null,
      variant: 'default',
      fills: [{ slot: 'value', kind: 'figure', text: '18', refs: [] }],
      anchors: [{ beat: 'land', wordIndex: 1 }],
    });
    const useId = (recorded.body as { id: string }).id;

    const revised = await reviseMove(e2e, moveId, 'Add tighter transition hold');
    const v2 = revised.version as MoveVersionDetail;
    expect(v2).toMatchObject({ versionNumber: 2, status: 'proposed', buildStatus: 'building' });

    // M4/N3: the use still points at v1, untouched, and v2 has none.
    const v1Uses = await listMoveUses(e2e, v1Id);
    expect(v1Uses).toHaveLength(1);
    expect(v1Uses[0]).toMatchObject({ id: useId, moveVersionId: v1Id, cutRef: 'cut_01' });
    expect(v1Uses[0]!.updatedAt).toBe((recorded.body as { updatedAt: string }).updatedAt);
    expect(await listMoveUses(e2e, v2.id)).toEqual([]);
    // And the use survives a later revision of the move.
    const revisedAgain = await (async () => {
      await setRunStatus(e2e, revised.runId, 'failed');
      await updateVersion(e2e, v2.id, {
        buildStatus: 'failed',
        failedTask: 'playbook.move.review',
      });
      return reviseMove(e2e, moveId, 'And a third pass');
    })();
    expect((revisedAgain.version as MoveVersionDetail).versionNumber).toBe(3);
    expect((await listMoveUses(e2e, v1Id)).map((use) => use.id)).toEqual([useId]);
  });

  it('[REQ-playbook-004.S2] POST /playbook/uses rejects an invalid variant, missing required slot, wrong material, over-limit text, and a missing beat anchor with 400 and persists nothing', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-uses-invalid', name: 'Number Lands Uses Invalid' }),
    );
    const versionId = created.move.versions[0]!.id;
    await updateVersion(e2e, versionId, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });

    const valid = {
      moveVersionId: versionId,
      cutRef: 'cut_01',
      variant: 'default',
      fills: [{ slot: 'value', kind: 'figure', text: '18', refs: [] }],
      anchors: [{ beat: 'land', wordIndex: 1 }],
    };
    const cases: Array<{ label: string; body: Record<string, unknown>; message: string }> = [
      {
        label: 'unknown variant',
        body: { ...valid, variant: 'unknown' },
        message: 'Unknown variant "unknown". Allowed variants: default, compact',
      },
      {
        label: 'missing required slot',
        body: { ...valid, fills: [] },
        message: 'Required slot "value" is missing',
      },
      {
        label: 'wrong material kind',
        body: { ...valid, fills: [{ slot: 'value', kind: 'phrase', text: '18', refs: [] }] },
        message: 'Slot "value" expects material "figure", got "phrase"',
      },
      {
        label: 'text over maxChars',
        body: {
          ...valid,
          fills: [
            {
              slot: 'value',
              kind: 'figure',
              text: 'eighteen point four two point zero',
              refs: [],
            },
          ],
        },
        message: 'Slot "value" exceeds maxChars (34 > 24)',
      },
      {
        label: 'unknown slot',
        body: { ...valid, fills: [{ slot: 'nope', kind: 'figure', text: '18', refs: [] }] },
        message: 'Unknown slot "nope"',
      },
      {
        label: 'missing beat anchor',
        body: { ...valid, anchors: [] },
        message: 'Anchored beat "land" is missing a word anchor',
      },
      {
        label: 'unknown beat anchor',
        body: { ...valid, anchors: [{ beat: 'nope', wordIndex: 0 }] },
        message: 'Unknown beat "nope" in anchors',
      },
    ];

    for (const testCase of cases) {
      const refused = await http(e2e).post('/playbook/uses').send(testCase.body);
      expect(refused.status, testCase.label).toBe(400);
      const body = refused.body as OrpcErrorBody;
      expect(body, testCase.label).toMatchObject({
        code: 'BAD_REQUEST',
        status: 400,
        message: testCase.message,
      });
      expect(
        await e2e.database.pool
          .query<{ n: number }>(
            'SELECT count(*)::int AS n FROM playbook_move_uses WHERE move_version_id = $1',
            [versionId],
          )
          .then((result) => result.rows[0]!.n),
        testCase.label,
      ).toBe(0);
    }
  });

  it('[REQ-playbook-004.S2] POST /playbook/uses on a rejected version answers 409 CONFLICT and persists no row', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-uses-rejected', name: 'Number Lands Uses Rejected' }),
    );
    const versionId = created.move.versions[0]!.id;
    await rejectVersion(e2e, versionId);

    const refused = await http(e2e)
      .post('/playbook/uses')
      .send({
        moveVersionId: versionId,
        cutRef: 'cut_01',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '18', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 1 }],
      });

    expect(refused.status).toBe(409);
    expect(refused.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Cannot create a move use for a rejected move version',
    });
    expect(await listMoveUses(e2e, versionId)).toEqual([]);
  });

  it('[REQ-playbook-004.S2][REQ-playbook-004.S1] POST /playbook/uses and GET /playbook/versions/{id}/uses answer NOT_FOUND for an unknown versionId', async () => {
    const createMissing = await http(e2e)
      .post('/playbook/uses')
      .send({
        moveVersionId: 'mv_missing',
        cutRef: 'cut_01',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '18', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 1 }],
      });
    expect(createMissing.status).toBe(404);
    expect(createMissing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move version "mv_missing" was not found',
    });

    const listMissing = await http(e2e).get('/playbook/versions/mv_missing/uses');
    expect(listMissing.status).toBe(404);
    expect(listMissing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move version "mv_missing" was not found',
    });
  });
});
