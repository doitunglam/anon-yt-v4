import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { describe, expect, it } from 'vitest';
import {
  ApproveMoveVersionInputSchema,
  ApproveMoveVersionOutputSchema,
  BEAT_ANCHOR_KINDS,
  BuildMoveVersionInputSchema,
  CreateMoveInputSchema,
  CreateMoveUseInputSchema,
  EVIDENCE_TYPES,
  MATERIAL_KINDS,
  MOVE_BUILD_STATUSES,
  MOVE_CARRIES,
  MOVE_FAMILIES,
  MOVE_VERSION_STATUSES,
  MoveCardSchema,
  MoveDetailSchema,
  MoveEventsInputSchema,
  MoveUseSchema,
  MoveVersionDetailSchema,
  PLAYBOOK_DEFAULTS,
  PLAYBOOK_MOVE_TASK_NAMES,
  RejectMoveVersionInputSchema,
  ResolveSceneNeedOutputSchema,
  RetryMoveBuildInputSchema,
  RetryMoveBuildOutputSchema,
  ReviseMoveInputSchema,
  SceneNeedInputSchema,
  TIMING_TOKENS,
  contract,
} from './index.js';

const BASE_CREATE_MOVE = {
  key: 'number-lands',
  name: 'Number Lands',
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude' as const],
  useWhen: 'A single figure carries the beat.',
  avoidWhen: 'Multiple metrics need side-by-side comparison.',
  carries: 'graphic' as const,
  family: 'document' as const,
  slots: [
    { name: 'value', material: 'figure' as const, maxChars: 24, required: true },
    { name: 'label', material: 'phrase' as const, maxChars: 48, required: false },
  ],
  variants: ['default', 'compact'],
  beats: [
    { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.5 },
  ],
};

describe('@aio/contract playbook schemas', () => {
  it('[REQ-playbook-002.S1] validates MoveCard, MoveVersionDetail, MoveDetail without channelId and generates OpenAPI paths', async () => {
    const parsedCreate = CreateMoveInputSchema.parse(BASE_CREATE_MOVE);
    expect(parsedCreate.key).toBe('number-lands');
    expect('channelId' in parsedCreate).toBe(false);

    const version = MoveVersionDetailSchema.parse({
      id: 'mv_1',
      moveId: 'move_1',
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      intent: BASE_CREATE_MOVE.intent,
      evidenceTypes: BASE_CREATE_MOVE.evidenceTypes,
      useWhen: BASE_CREATE_MOVE.useWhen,
      avoidWhen: BASE_CREATE_MOVE.avoidWhen,
      carries: 'graphic',
      family: 'document',
      slots: BASE_CREATE_MOVE.slots,
      variants: BASE_CREATE_MOVE.variants,
      beats: BASE_CREATE_MOVE.beats,
      sample: null,
      reviewRun: null,
      notes: null,
      activeRunId: null,
      retryCount: 0,
      failedTask: null,
      failedError: null,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(version.versionNumber).toBe(1);

    const detail = MoveDetailSchema.parse({
      id: 'move_1',
      key: 'number-lands',
      name: 'Number Lands',
      activeVersionId: 'mv_1',
      versions: [version],
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(detail.versions).toHaveLength(1);

    const card = MoveCardSchema.parse({
      moveId: 'move_1',
      versionId: 'mv_1',
      key: 'number-lands',
      name: 'Number Lands',
      versionNumber: 1,
      status: 'approved',
      buildStatus: 'ready',
      intent: BASE_CREATE_MOVE.intent,
      evidenceTypes: BASE_CREATE_MOVE.evidenceTypes,
      useWhen: BASE_CREATE_MOVE.useWhen,
      avoidWhen: BASE_CREATE_MOVE.avoidWhen,
      carries: 'graphic',
      family: 'document',
      slots: BASE_CREATE_MOVE.slots,
      variants: BASE_CREATE_MOVE.variants,
      beats: BASE_CREATE_MOVE.beats,
      failedTask: null,
    });
    expect(card.key).toBe('number-lands');

    const generator = new OpenAPIGenerator({
      schemaConverters: [new ZodToJsonSchemaConverter()],
    });
    const spec = await generator.generate(contract, {
      info: { title: 'Test', version: '0.0.1' },
    });
    const paths = Object.keys(spec.paths ?? {});
    expect(paths).toContain('/playbook/moves');
    expect(paths).toContain('/playbook/moves/{moveId}');
    expect(paths).toContain('/playbook/resolve-scene-need');
    expect(paths).toContain('/playbook/versions/{versionId}/build');
    expect(paths).toContain('/playbook/versions/{versionId}/approve');
    expect(paths).toContain('/playbook/versions/{versionId}/reject');
    expect(paths).toContain('/playbook/moves/{moveId}/revise');
    expect(paths).toContain('/playbook/versions/{versionId}/retry');
    expect(paths).toContain('/playbook/versions/{versionId}/events');
    expect(paths).toContain('/playbook/uses');
    expect(paths).toContain('/playbook/versions/{versionId}/uses');
  });

  it('[REQ-playbook-002.S2] rejects invalid timing tokens, duplicate slot/beat names, empty arrays, and digits in move name', () => {
    expect(EVIDENCE_TYPES).toEqual([
      'source-proof',
      'mechanism',
      'magnitude',
      'consequence',
      'context',
    ]);
    expect(MOVE_CARRIES).toEqual(['graphic', 'text']);
    expect(MOVE_FAMILIES).toEqual(['document', 'illustration']);
    expect(MATERIAL_KINDS).toEqual(['filing-excerpt', 'figure', 'series', 'headline', 'phrase']);
    expect(BEAT_ANCHOR_KINDS).toEqual(['subject-word', 'number-spoken', 'clause-start', 'none']);
    expect(TIMING_TOKENS).toEqual(['fast', 'moderate', 'slow']);
    expect(PLAYBOOK_DEFAULTS.timing).toEqual({ fast: 0.3, moderate: 0.6, slow: 1.2 });

    // Invalid timing token ("0.5s" instead of fast|moderate|slow)
    expect(() =>
      CreateMoveInputSchema.parse({
        ...BASE_CREATE_MOVE,
        beats: [{ name: 'land', anchor: 'number-spoken', timing: '0.5s', holdSec: 1.5 }],
      }),
    ).toThrow();

    // Duplicate slot names
    expect(() =>
      CreateMoveInputSchema.parse({
        ...BASE_CREATE_MOVE,
        slots: [
          { name: 'headline', material: 'headline', maxChars: 60, required: true },
          { name: 'headline', material: 'phrase', maxChars: 40, required: false },
        ],
      }),
    ).toThrow(/Duplicate slot name/);

    // Duplicate beat names
    expect(() =>
      CreateMoveInputSchema.parse({
        ...BASE_CREATE_MOVE,
        beats: [
          { name: 'land', anchor: 'number-spoken', timing: 'fast', holdSec: 1 },
          { name: 'land', anchor: 'none', timing: 'slow', holdSec: 2 },
        ],
      }),
    ).toThrow(/Duplicate beat name/);

    // Digits in move name
    expect(() =>
      CreateMoveInputSchema.parse({
        ...BASE_CREATE_MOVE,
        name: 'Q4 Revenue 2024',
      }),
    ).toThrow();

    // Empty evidenceTypes, variants, or beats
    expect(() => CreateMoveInputSchema.parse({ ...BASE_CREATE_MOVE, evidenceTypes: [] })).toThrow();
    expect(() => CreateMoveInputSchema.parse({ ...BASE_CREATE_MOVE, variants: [] })).toThrow();
    expect(() => CreateMoveInputSchema.parse({ ...BASE_CREATE_MOVE, beats: [] })).toThrow();
  });

  it('[REQ-playbook-003.S4] validates lifecycle statuses, task names, and build/approve/reject/revise/retry inputs', () => {
    expect(MOVE_VERSION_STATUSES).toEqual(['proposed', 'approved', 'rejected']);
    expect(MOVE_BUILD_STATUSES).toEqual(['idle', 'building', 'ready', 'failed']);
    expect(PLAYBOOK_MOVE_TASK_NAMES).toEqual([
      'playbook.move.draft',
      'playbook.move.measure',
      'playbook.move.review',
      'playbook.move.revise',
      'playbook.move.finalize',
    ]);

    expect(BuildMoveVersionInputSchema.parse({ versionId: 'mv_1', notes: 'Tighten beat' })).toEqual(
      { versionId: 'mv_1', notes: 'Tighten beat' },
    );
    expect(ApproveMoveVersionInputSchema.parse({ versionId: 'mv_1', note: 'Clean' })).toEqual({
      versionId: 'mv_1',
      note: 'Clean',
    });
    expect(
      ApproveMoveVersionOutputSchema.parse({ ok: true, runId: 'run_1', status: 'proposed' }),
    ).toEqual({ ok: true, runId: 'run_1', status: 'proposed' });
    expect(RejectMoveVersionInputSchema.parse({ versionId: 'mv_1', note: 'Too busy' })).toEqual({
      versionId: 'mv_1',
      note: 'Too busy',
    });
    expect(ReviseMoveInputSchema.parse({ moveId: 'move_1', notes: 'Add compact variant' })).toEqual(
      { moveId: 'move_1', notes: 'Add compact variant' },
    );
    expect(() => ReviseMoveInputSchema.parse({ moveId: 'move_1', notes: '   ' })).toThrow();
    expect(RetryMoveBuildInputSchema.parse({ versionId: 'mv_1' })).toEqual({ versionId: 'mv_1' });
    expect(
      RetryMoveBuildOutputSchema.parse({ runId: 'run_1', failedTask: 'playbook.move.review' }),
    ).toEqual({ runId: 'run_1', failedTask: 'playbook.move.review' });
    expect(MoveEventsInputSchema.parse({ versionId: 'mv_1', afterSeq: 2 })).toEqual({
      versionId: 'mv_1',
      afterSeq: 2,
    });
  });

  it('[REQ-playbook-004.S3] validates SceneNeedInput, ResolveSceneNeedOutput, CreateMoveUseInput, and MoveUseSchema', () => {
    const need = SceneNeedInputSchema.parse({
      intent: 'Land the quarterly revenue figure on screen',
      feel: 'impact',
      evidence: 'magnitude',
      materialKinds: ['figure', 'phrase'],
      anchors: [4],
      cutRef: 'cut_01',
    });
    expect(need.evidence).toBe('magnitude');

    const pulled = ResolveSceneNeedOutputSchema.parse({
      outcome: 'pulled',
      matchedVersionId: 'mv_1',
      suggestedVariant: 'default',
      matchedMove: {
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        status: 'approved',
        buildStatus: 'ready',
        intent: BASE_CREATE_MOVE.intent,
        evidenceTypes: ['magnitude'],
        useWhen: '',
        avoidWhen: '',
        carries: 'graphic',
        family: 'document',
        slots: BASE_CREATE_MOVE.slots,
        variants: ['default', 'compact'],
        beats: BASE_CREATE_MOVE.beats,
        failedTask: null,
      },
      candidates: [],
    });
    expect(pulled.outcome).toBe('pulled');

    const createUse = CreateMoveUseInputSchema.parse({
      moveVersionId: 'mv_1',
      cutRef: 'cut_01',
      variant: 'default',
      fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: ['F1'] }],
      anchors: [{ beat: 'land', wordIndex: 4 }],
    });
    expect(createUse.fills).toHaveLength(1);

    const moveUse = MoveUseSchema.parse({
      id: 'mu_1',
      moveVersionId: 'mv_1',
      cutRef: 'cut_01',
      episodeId: null,
      variant: 'default',
      fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: ['F1'] }],
      anchors: [{ beat: 'land', wordIndex: 4 }],
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(moveUse.moveVersionId).toBe('mv_1');
  });
});
