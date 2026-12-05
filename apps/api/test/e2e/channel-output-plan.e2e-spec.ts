import type { ChannelDetail, OutputType, OutputTypeInput } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  createChannel,
  definitionsOf,
  getChannel,
  advanceClock,
  http,
  listChannels,
  listPresets,
  outputTypeIdsByName,
  outputTypeNames,
  saveDefinitions,
  savePlan,
  type OrpcErrorBody,
} from '../support/channel-api.js';

const BUILT_IN_KINDS = [
  'series-plan',
  'fact-sheet',
  'clippings',
  'script',
  'voice-over',
  'shot-list',
  'moves',
  'cut-renders',
  'video',
  'package',
  'thumbnail',
  'shorts',
  'document',
  'fields',
];

/** A plan entry as the API takes it, copied from a stored type (no id means "new type"). */
function asInput(type: OutputType): OutputTypeInput {
  const { id, ...rest } = type;
  return { ...rest, id };
}

function typeNamed(channel: { outputPlan: { types: OutputType[] } }, name: string): OutputType {
  const found = channel.outputPlan.types.find((type) => type.name === name);
  if (!found) throw new Error(`the plan has no output type named ${name}`);
  return found;
}

describe('channels output plan HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-channel-004.S1] GET /channels/presets returns both niches, five ordered steps and 14 fully described kinds', async () => {
    const presets = await listPresets(e2e);

    expect(presets.presets.map((preset) => preset.id)).toEqual(['finance', 'custom']);
    expect(presets.steps.map((step) => step.id)).toEqual([
      'topic',
      'investigation',
      'script',
      'material',
      'assembly',
    ]);
    expect(presets.steps.map((step) => step.order)).toEqual([1, 2, 3, 4, 5]);
    expect(presets.steps).toEqual([
      { id: 'topic', order: 1, label: 'Topic' },
      { id: 'investigation', order: 2, label: 'Investigation' },
      { id: 'script', order: 3, label: 'Script' },
      { id: 'material', order: 4, label: 'Material' },
      { id: 'assembly', order: 5, label: 'Assembly' },
    ]);

    // M1: the 14 built-in kinds, each with its step, prerequisite kinds and cardinality.
    expect(presets.outputKinds.map((kind) => kind.id)).toEqual(BUILT_IN_KINDS);
    expect(
      presets.outputKinds.map((kind) => ({
        id: kind.id,
        step: kind.step,
        needs: kind.needs,
        max: kind.max,
      })),
    ).toStrictEqual([
      { id: 'series-plan', step: 'topic', needs: [], max: 1 },
      { id: 'fact-sheet', step: 'investigation', needs: ['series-plan'], max: null },
      { id: 'clippings', step: 'investigation', needs: ['fact-sheet'], max: null },
      { id: 'script', step: 'script', needs: ['fact-sheet'], max: null },
      { id: 'voice-over', step: 'script', needs: ['script'], max: null },
      { id: 'shot-list', step: 'script', needs: ['voice-over', 'clippings'], max: null },
      { id: 'moves', step: 'material', needs: ['shot-list'], max: null },
      { id: 'cut-renders', step: 'material', needs: ['shot-list', 'moves'], max: null },
      { id: 'video', step: 'assembly', needs: ['cut-renders', 'voice-over'], max: null },
      { id: 'package', step: 'assembly', needs: ['script'], max: null },
      { id: 'thumbnail', step: 'assembly', needs: ['script'], max: 2 },
      { id: 'shorts', step: 'assembly', needs: ['video'], max: null },
      { id: 'document', step: 'any', needs: [], max: null },
      { id: 'fields', step: 'any', needs: [], max: null },
    ]);

    // Labels, the parts model and the default checklists (Voice-over and Video carry the core ones).
    expect(
      Object.fromEntries(
        presets.outputKinds.map((kind) => [
          kind.id,
          { label: kind.label, parts: kind.parts, defaultChecklist: kind.defaultChecklist },
        ]),
      ),
    ).toStrictEqual({
      'series-plan': { label: 'Series plan', parts: false, defaultChecklist: [] },
      'fact-sheet': { label: 'Fact sheet', parts: false, defaultChecklist: [] },
      clippings: { label: 'Clippings', parts: true, defaultChecklist: [] },
      script: { label: 'Script', parts: false, defaultChecklist: [] },
      'voice-over': {
        label: 'Voice-over',
        parts: true,
        defaultChecklist: [
          'Audio levels are consistent with no clipping or background noise',
          'Pronunciation of tickers, names, and numbers matches the script',
          'Pacing and pauses leave clean room for visual cuts',
        ],
      },
      'shot-list': { label: 'Shot list', parts: false, defaultChecklist: [] },
      moves: { label: 'Moves', parts: true, defaultChecklist: [] },
      'cut-renders': { label: 'Cut renders', parts: true, defaultChecklist: [] },
      video: {
        label: 'Video',
        parts: false,
        defaultChecklist: [
          'Audio and visual cuts stay in sync from intro to outro',
          'Every claim and graphic matches the approved script and fact sheet',
          'No missing frames, placeholder text, or render artifacts',
        ],
      },
      package: { label: 'Package', parts: false, defaultChecklist: [] },
      thumbnail: { label: 'Thumbnail', parts: false, defaultChecklist: [] },
      shorts: { label: 'Shorts', parts: true, defaultChecklist: [] },
      document: { label: 'Document', parts: false, defaultChecklist: [] },
      fields: { label: 'Fields', parts: false, defaultChecklist: [] },
    });
    // Only Voice-over and Video carry a default checklist (design → core checklists).
    expect(
      presets.outputKinds.filter((kind) => kind.defaultChecklist.length > 0).map((kind) => kind.id),
    ).toEqual(['voice-over', 'video']);
    // No kind has a non-empty default part checklist.
    expect(presets.outputKinds.map((kind) => kind.defaultPartChecklist)).toEqual(
      Array.from({ length: 14 }, () => []),
    );
  });

  it('[REQ-channel-031.S1] GET /channels/presets returns custom-field presets for finance and custom niches', async () => {
    const presets = await listPresets(e2e);
    const finance = presets.presets.find((p) => p.id === 'finance') as
      | (Record<string, unknown> & { fields?: Array<Record<string, unknown>> })
      | undefined;
    const custom = presets.presets.find((p) => p.id === 'custom') as
      | (Record<string, unknown> & { fields?: Array<Record<string, unknown>> })
      | undefined;

    expect(finance?.fields).toHaveLength(8);
    expect(finance?.fields?.map((f) => [f.level, f.label, f.filledBy])).toEqual([
      ['channel', 'Target audience', 'owner'],
      ['channel', 'Disclaimer tagline', 'owner'],
      ['channel', 'House tone', 'owner'],
      ['series', 'Core thesis', 'owner'],
      ['series', 'Key tickers', 'owner'],
      ['episode', 'Episode angle', 'owner'],
      ['episode', 'Primary sources', 'owner'],
      ['episode', 'Key numbers', 'owner'],
    ]);
    expect(finance?.fields?.every((f) => Array.isArray(f.givenTo) && f.givenTo.length === 0)).toBe(
      true,
    );

    expect(custom?.fields).toHaveLength(4);
    expect(custom?.fields?.map((f) => [f.level, f.label, f.filledBy])).toEqual([
      ['channel', 'Target audience', 'owner'],
      ['channel', 'House tone', 'owner'],
      ['series', 'Series premise', 'owner'],
      ['episode', 'Episode focus', 'owner'],
    ]);
    expect(custom?.fields?.every((f) => Array.isArray(f.givenTo) && f.givenTo.length === 0)).toBe(
      true,
    );
  });

  it('[REQ-channel-004.S2] PUT output-plan rejects a video type in step topic', async () => {
    const created = await createChannel(e2e, { name: 'Wrong Step', niche: 'finance' });

    const response = await http(e2e)
      .put(`/channels/${created.id}/output-plan`)
      .send({
        types: [
          ...created.outputPlan.types.map(asInput),
          { name: 'Video in topic', kind: 'video', step: 'topic', approver: 'agent' },
        ],
        basePlan: created.outputPlan,
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'Output kind "video" belongs to step "assembly", not "topic"',
    });
  });

  it('[REQ-channel-004.S3] a rejected plan leaves the stored plan and updatedAt unchanged', async () => {
    const created = await createChannel(e2e, { name: 'Reject Keeps', niche: 'finance' });
    const withoutShorts = created.outputPlan.types.filter((type) => type.name !== 'Shorts');

    const response = await http(e2e)
      .put(`/channels/${created.id}/output-plan`)
      .send({
        types: [
          ...withoutShorts.map(asInput),
          { name: 'Video in topic', kind: 'video', step: 'topic', approver: 'agent' },
        ],
        salvage: 'manual',
        basePlan: created.outputPlan,
      });
    expect(response.status).toBe(400);

    const stored = await getChannel(e2e, created.id);
    expect(stored.outputPlan.types.map((type) => type.name)).toEqual(
      created.outputPlan.types.map((type) => type.name),
    );
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(stored.outputPlan.salvage).toBe('ai');
    expect(stored.updatedAt).toBe(created.updatedAt);
  });

  it('[REQ-channel-006.S1] PUT output-plan adds a document output, keeps ids and changes salvage', async () => {
    const created = await createChannel(e2e, { name: 'Plan Edit', niche: 'finance' });
    const scriptId = typeNamed(created, 'Script').id;

    const saved = await savePlan(e2e, created.id, {
      types: created.outputPlan.types
        .map((type): OutputTypeInput =>
          type.name === 'Script' ? { ...asInput(type), approver: 'agent' } : asInput(type),
        )
        .concat([
          {
            name: 'Sponsor Read',
            kind: 'document',
            step: 'script',
            approver: 'owner',
            brief: '',
            checklist: [],
            partChecklist: [],
            settings: {},
          },
        ]),
      salvage: 'manual',
      basePlan: created.outputPlan,
    });

    const sponsor = typeNamed(saved, 'Sponsor Read');
    expect(sponsor).toMatchObject({ kind: 'document', step: 'script', approver: 'owner' });
    expect(sponsor.id).not.toBe(scriptId);
    expect(typeNamed(saved, 'Script')).toMatchObject({ id: scriptId, approver: 'agent' });
    expect(saved.outputPlan.salvage).toBe('manual');
    expect(saved.outputPlan.types).toHaveLength(15);

    const fetched = await getChannel(e2e, created.id);
    expect(typeNamed(fetched, 'Sponsor Read').id).toBe(sponsor.id);
    expect(typeNamed(fetched, 'Script').id).toBe(scriptId);
    expect(fetched.outputPlan.salvage).toBe('manual');
  });

  it('[REQ-channel-006.S2] PUT output-plan without Shorts removes it and keeps the plan valid', async () => {
    const created = await createChannel(e2e, { name: 'Drop Shorts', niche: 'finance' });

    const saved = await savePlan(e2e, created.id, {
      types: created.outputPlan.types.filter((type) => type.name !== 'Shorts').map(asInput),
      basePlan: created.outputPlan,
    });

    expect(outputTypeNames(saved)).not.toContain('Shorts');
    expect(outputTypeNames(saved)).toHaveLength(13);
    expect(saved.planValidation.valid).toBe(true);
  });

  it('[REQ-channel-006.S3] PUT output-plan stores output types in the order sent', async () => {
    const created = await createChannel(e2e, { name: 'Reorder', niche: 'finance' });
    const types = [...created.outputPlan.types];
    const thumbnailA = types.findIndex((type) => type.name === 'Thumbnail A');
    const thumbnailB = types.findIndex((type) => type.name === 'Thumbnail B');
    [types[thumbnailA], types[thumbnailB]] = [types[thumbnailB]!, types[thumbnailA]!];

    const saved = await savePlan(e2e, created.id, {
      types: types.map(asInput),
      basePlan: created.outputPlan,
    });

    expect(outputTypeNames(saved).slice(-5)).toEqual([
      'Video',
      'Package',
      'Thumbnail B',
      'Thumbnail A',
      'Shorts',
    ]);
    expect(outputTypeNames(saved).slice(0, 9)).toEqual(outputTypeNames(created).slice(0, 9));
  });

  it('[REQ-channel-006.S4] PUT output-plan rejects a duplicate output-type id and stores nothing', async () => {
    const created = await createChannel(e2e, { name: 'Dup Ids', niche: 'finance' });
    const shorts = typeNamed(created, 'Shorts');

    const response = await http(e2e)
      .put(`/channels/${created.id}/output-plan`)
      .send({
        types: [...created.outputPlan.types.map(asInput), asInput(shorts)],
        basePlan: created.outputPlan,
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect((response.body as OrpcErrorBody).message).toBe(`Output ${shorts.id} listed twice`);

    const stored = await getChannel(e2e, created.id);
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(stored.updatedAt).toBe(created.updatedAt);
  });

  it('[REQ-channel-006.S5] PUT output-plan without salvage keeps the stored mode', async () => {
    const created = await createChannel(e2e, { name: 'Keep Salvage', niche: 'finance' });
    const manual = await savePlan(e2e, created.id, {
      types: created.outputPlan.types.map(asInput),
      salvage: 'manual',
      basePlan: created.outputPlan,
    });
    expect(manual.outputPlan.salvage).toBe('manual');

    const withoutSalvage = await savePlan(e2e, created.id, {
      types: manual.outputPlan.types.map(asInput),
      basePlan: manual.outputPlan,
    });

    expect(withoutSalvage.outputPlan.salvage).toBe('manual');
    expect((await getChannel(e2e, created.id)).outputPlan.salvage).toBe('manual');
  });

  it('[REQ-channel-007.S2] PUT output-plan stores an invalid plan and reports the missing prerequisite', async () => {
    const created = await createChannel(e2e, { name: 'Missing Fact Sheet', niche: 'finance' });
    const types = [typeNamed(created, 'Series plan'), typeNamed(created, 'Script')];

    const saved = await savePlan(e2e, created.id, {
      types: types.map(asInput),
      basePlan: created.outputPlan,
    });

    // N2: the edit is never lost: the plan is stored and its problems are reported.
    expect(outputTypeNames(saved)).toEqual(['Series plan', 'Script']);
    expect(saved.planValidation.valid).toBe(false);
    expect(saved.planValidation.problems).toContainEqual(
      expect.objectContaining({ message: 'Script needs Fact sheet' }),
    );
    expect(saved.planValidation.refusal).toBe('Script needs Fact sheet');
    expect((await getChannel(e2e, created.id)).planValidation.refusal).toBe(
      'Script needs Fact sheet',
    );
  });

  it('[REQ-channel-008.S1] PUT review-map/{step} sets every output of that step to the agent', async () => {
    const created = await createChannel(e2e, { name: 'Step Auto', niche: 'finance' });
    expect(typeNamed(created, 'Script').approver).toBe('owner');

    const response = await http(e2e)
      .put(`/channels/${created.id}/review-map/script`)
      .send({ step: 'script', mode: 'auto' })
      .expect(200);

    const saved = response.body as ChannelDetail;
    const scriptTypes = saved.outputPlan.types.filter((type) => type.step === 'script');
    expect(scriptTypes.length).toBeGreaterThan(1);
    expect([...new Set(scriptTypes.map((type) => type.approver))]).toEqual(['agent']);
    expect(saved.reviewMap.steps.find((step) => step.step === 'script')).toMatchObject({
      mode: 'auto',
      ownerApprovedCount: 0,
    });
    // The step outside `script` keeps its owner gate.
    expect(saved.reviewMap.steps.find((step) => step.step === 'topic')).toMatchObject({
      mode: 'owner',
      ownerApprovedCount: 1,
    });

    // M2: the change is stored, not just echoed: GET reports the same approvers and review map.
    const fetched = await getChannel(e2e, created.id);
    expect([
      ...new Set(
        fetched.outputPlan.types
          .filter((type) => type.step === 'script')
          .map((type) => type.approver),
      ),
    ]).toEqual(['agent']);
    expect(fetched.reviewMap.steps.find((step) => step.step === 'script')).toMatchObject({
      mode: 'auto',
      ownerApprovedCount: 0,
      outputCount: scriptTypes.length,
    });
    // N1: no output type outside `script` changed, and no other attribute of a script type did.
    const outsideBefore = created.outputPlan.types.filter((type) => type.step !== 'script');
    const outsideAfter = fetched.outputPlan.types.filter((type) => type.step !== 'script');
    expect(outsideAfter).toStrictEqual(outsideBefore);
    expect(
      fetched.outputPlan.types
        .filter((type) => type.step === 'script')
        .map(({ approver: _approver, ...rest }) => rest),
    ).toStrictEqual(
      created.outputPlan.types
        .filter((type) => type.step === 'script')
        .map(({ approver: _approver, ...rest }) => rest),
    );
  });

  it('[REQ-channel-008.S2] setting all five steps to auto activates full-vibe mode', async () => {
    const created = await createChannel(e2e, { name: 'Full Vibe', niche: 'finance' });

    for (const step of ['topic', 'investigation', 'script', 'material', 'assembly'] as const) {
      await http(e2e)
        .put(`/channels/${created.id}/review-map/${step}`)
        .send({ step, mode: 'auto' })
        .expect(200);
    }

    const fetched = await getChannel(e2e, created.id);
    expect([...new Set(fetched.outputPlan.types.map((type) => type.approver))]).toEqual(['agent']);
    expect(fetched.reviewMap.fullVibe).toBe(true);
    expect(fetched.reviewMap.steps.map((step) => step.mode)).toEqual([
      'auto',
      'auto',
      'auto',
      'auto',
      'auto',
    ]);

    const summary = (await listChannels(e2e)).find((channel) => channel.id === created.id);
    expect(summary).toMatchObject({ ownerGateCount: 0, fullVibe: true });
  });

  it('[REQ-channel-020.S1] removing an output type prunes givenTo and the level saves again', async () => {
    const created = await createChannel(e2e, { name: 'Prune GivenTo', niche: 'finance' });
    const ids = outputTypeIdsByName(created);
    const scriptId = ids['Script']!;
    const shortsId = ids['Shorts']!;

    const withClipHook = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        {
          label: 'Clip Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [shortsId, scriptId],
        },
      ],
      definitionsOf(created, 'episode'),
    );
    expect(definitionsOf(withClipHook, 'episode').find((d) => d.key === 'clip-hook')).toMatchObject({
      key: 'clip-hook',
      givenTo: [shortsId, scriptId],
      removed: false,
    });

    const pruned = await savePlan(e2e, created.id, {
      types: created.outputPlan.types.filter((type) => type.id !== shortsId).map(asInput),
      basePlan: created.outputPlan,
    });
    expect(definitionsOf(pruned, 'episode')[0]).toMatchObject({
      key: 'clip-hook',
      givenTo: [scriptId],
      removed: false,
    });

    const resaved = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        {
          key: 'clip-hook',
          label: 'Clip Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [scriptId],
        },
        { label: 'Key Stat', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(pruned, 'episode'),
    );

    const episodeFields = definitionsOf(resaved, 'episode').filter(
      (definition) => !definition.removed,
    );
    expect(episodeFields.map((definition) => definition.key).sort()).toEqual([
      'clip-hook',
      'key-stat',
    ]);
    expect(episodeFields.every((definition) => !definition.removed)).toBe(true);
  });

  it('[REQ-channel-022.S1] a stale base plan answers 409 CONFLICT and a refetch retry succeeds', async () => {
    const created = await createChannel(e2e, { name: 'Stale Plan', niche: 'finance' });
    const p0 = created.outputPlan;
    expect(
      p0.types.filter((type) => type.step === 'script').map((type) => type.approver),
    ).toContain('owner');

    await http(e2e)
      .put(`/channels/${created.id}/review-map/script`)
      .send({ step: 'script', mode: 'auto' })
      .expect(200);

    const stale = await http(e2e)
      .put(`/channels/${created.id}/output-plan`)
      .send({ types: p0.types.map(asInput), salvage: 'manual', basePlan: p0 });

    expect(stale.status).toBe(409);
    expect(stale.headers['content-type']).toMatch(/^application\/json/);
    expect(stale.body).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Output plan changed elsewhere',
    });

    // N2: the rejected save wrote nothing: the toggle's change stands and salvage is still "ai".
    const afterConflict = await getChannel(e2e, created.id);
    expect([
      ...new Set(
        afterConflict.outputPlan.types
          .filter((type) => type.step === 'script')
          .map((type) => type.approver),
      ),
    ]).toEqual(['agent']);
    expect(afterConflict.outputPlan.salvage).toBe('ai');

    const p1 = afterConflict.outputPlan;
    const retried = await savePlan(e2e, created.id, {
      types: p1.types.map(asInput),
      salvage: 'manual',
      basePlan: p1,
    });
    expect(retried.outputPlan.salvage).toBe('manual');
    expect([
      ...new Set(
        retried.outputPlan.types
          .filter((type) => type.step === 'script')
          .map((type) => type.approver),
      ),
    ]).toEqual(['agent']);
  });

  it('[REQ-channel-022.S1] two simultaneous plan saves on the same base let exactly one win', async () => {
    const created = await createChannel(e2e, { name: 'Concurrent Plan', niche: 'finance' });
    const p0 = created.outputPlan;
    const trimmed = p0.types.filter((type) => type.name !== 'Shorts').map(asInput);

    // Two requests in flight on the same base: whichever commits second must see the plan moved
    // and answer CONFLICT. This proves the HTTP contract for an in-flight pair; the controlled
    // interleaving races themselves are the IT layer's job (spec-standard §3).
    const [manualSave, trimSave] = await Promise.all([
      http(e2e)
        .put(`/channels/${created.id}/output-plan`)
        .send({ types: p0.types.map(asInput), salvage: 'manual', basePlan: p0 }),
      http(e2e)
        .put(`/channels/${created.id}/output-plan`)
        .send({ types: trimmed, salvage: 'ai', basePlan: p0 }),
    ]);

    // One save applies; the other is answered CONFLICT and writes nothing (N1, N2).
    expect([manualSave.status, trimSave.status].sort()).toEqual([200, 409]);
    const conflict = manualSave.status === 409 ? manualSave : trimSave;
    expect(conflict.body).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Output plan changed elsewhere',
    });

    const stored = await getChannel(e2e, created.id);
    if (manualSave.status === 200) {
      expect(stored.outputPlan).toMatchObject({ salvage: 'manual' });
      expect(stored.outputPlan.types).toHaveLength(14);
    } else {
      expect(stored.outputPlan).toMatchObject({ salvage: 'ai' });
      expect(outputTypeNames(stored)).not.toContain('Shorts');
      expect(stored.outputPlan.types).toHaveLength(13);
    }
  });

  it('[REQ-channel-022.S4] PUT output-plan without basePlan answers 400 and writes nothing', async () => {
    const created = await createChannel(e2e, { name: 'No Base', niche: 'finance' });
    advanceClock(e2e, 1_000);

    const response = await http(e2e)
      .put(`/channels/${created.id}/output-plan`)
      .send({
        types: created.outputPlan.types.slice(1).map(({ id, ...rest }) => ({ id, ...rest })),
        salvage: 'manual',
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect((response.body as OrpcErrorBody).data?.issues).toContainEqual(
      expect.objectContaining({ path: ['basePlan'] }),
    );

    const stored = await getChannel(e2e, created.id);
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(stored.outputPlan.salvage).toBe('ai');
    expect(stored.updatedAt).toBe(created.updatedAt);
  });
});
