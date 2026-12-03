import { describe, expect, it } from 'vitest';
import {
  ChannelNotFoundError,
  InvalidChannelInputError,
  InvalidFieldDefinitionError,
  InvalidFieldValueError,
} from '../domain/channel.js';
import { saveDefinitions, savePlan } from '../testing/channel-saves.js';
import { createInMemoryChannels } from '../testing/in-memory-channels.js';

/** The shared in-memory repository: the same required port and semantics as Postgres (REQ-channel-024). */
function createMocks() {
  return createInMemoryChannels();
}

describe('ChannelsService', () => {
  it('[REQ-channel-001.S2] creates a finance channel from preset and a custom channel with empty plan', async () => {
    const { service } = createMocks();

    const finance = await service.createChannel({
      name: 'Anon Analyst',
      niche: 'finance',
      description: 'Plain-English breakdowns of public filings and market mechanics.',
    });

    expect(finance.niche).toBe('finance');
    expect(finance.language).toBe('English');
    expect(finance.outputPlan.types).toHaveLength(14);
    expect(new Set(finance.outputPlan.types.map((t) => t.id)).size).toBe(14);
    expect(finance.planValidation.valid).toBe(true);
    expect(finance.planValidation.refusal).toBeNull();
    expect(finance.activity).toEqual({
      producing: false,
      waitingCount: 0,
      activeItemsCount: 0,
    });

    const custom = await service.createChannel({
      name: 'Lab Channel',
      niche: 'custom',
    });

    expect(custom.outputPlan).toEqual({ types: [], salvage: 'ai' });
    expect(custom.planValidation.valid).toBe(false);
    expect(custom.planValidation.refusal).toBe('No outputs');
  });

  it('[REQ-channel-002] lists, gets, and updates channel metadata while enforcing lean description and NotFound', async () => {
    const { service, advanceTime } = createMocks();

    await expect(service.getChannel({ channelId: 'ch_missing' })).rejects.toBeInstanceOf(
      ChannelNotFoundError,
    );

    const created = await service.createChannel({
      name: 'Anon Analyst',
      niche: 'finance',
    });

    advanceTime(5_000);
    const updated = await service.updateChannel({
      channelId: created.id,
      name: 'Macro Brief',
      language: 'English',
      description: 'Weekly macro explainers. Built from primary filings.',
    });

    expect(updated.name).toBe('Macro Brief');
    expect(updated.description).toBe('Weekly macro explainers. Built from primary filings.');
    expect(updated.updatedAt).not.toBe(created.updatedAt);

    await expect(
      service.updateChannel({
        channelId: created.id,
        description: 'One. Two. Three. Four.',
      }),
    ).rejects.toBeInstanceOf(InvalidChannelInputError);

    const list = await service.listChannels();
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe('Macro Brief');
  });

  it('[REQ-channel-003.S1] deletes a channel and cascades its custom field values', async () => {
    const { service, fieldValues } = createMocks();

    const created = await service.createChannel({
      name: 'Temp Channel',
      niche: 'finance',
    });
    await saveDefinitions(service, {
      channelId: created.id,
      level: 'channel',
      definitions: [
        {
          label: 'Tagline',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    await service.setFieldValues({
      channelId: created.id,
      level: 'channel',
      entityId: created.id,
      values: { tagline: 'Follow the money' },
    });
    expect(fieldValues.size).toBe(1);

    const res = await service.deleteChannel({ channelId: created.id });
    expect(res).toEqual({ ok: true });
    await expect(service.getChannel({ channelId: created.id })).rejects.toBeInstanceOf(
      ChannelNotFoundError,
    );
    expect(fieldValues.size).toBe(0);
    expect((await service.listChannels()).map((c) => c.id)).not.toContain(created.id);
    await expect(
      service.getFieldValues({ channelId: created.id, level: 'channel', entityId: created.id }),
    ).rejects.toBeInstanceOf(ChannelNotFoundError);
    await expect(service.deleteChannel({ channelId: created.id })).rejects.toBeInstanceOf(
      ChannelNotFoundError,
    );
  });

  it('[REQ-channel-004.S1][REQ-channel-004.S2] lists presets metadata and rejects output type in incompatible step', async () => {
    const { service } = createMocks();

    const meta = service.listPresets();
    expect(meta.presets.map((p) => p.id)).toEqual(['finance', 'custom']);
    expect(meta.steps.map((s) => s.id)).toEqual([
      'topic',
      'investigation',
      'script',
      'material',
      'assembly',
    ]);
    expect(meta.outputKinds).toHaveLength(14);

    const ch = await service.createChannel({ name: 'Test', niche: 'custom' });
    await expect(
      savePlan(service, {
        channelId: ch.id,
        types: [
          {
            name: 'Video',
            kind: 'video',
            step: 'topic',
            brief: '',
            checklist: [],
            partChecklist: [],
            approver: 'owner',
            settings: {},
          },
        ],
      }),
    ).rejects.toBeInstanceOf(InvalidChannelInputError);
  });

  it('[REQ-channel-006.S2] updates output types, adds document output, changes approver and salvage mode, and removes outputs', async () => {
    const { service } = createMocks();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });

    const nextTypes = ch.outputPlan.types
      .filter((t) => t.kind !== 'shorts')
      .map((t) => (t.kind === 'script' ? { ...t, approver: 'agent' as const } : t));
    nextTypes.push({
      id: 'out_sponsor',
      name: 'Sponsor Read',
      kind: 'document',
      step: 'script',
      brief: '60-second mid-roll read',
      checklist: [],
      partChecklist: [],
      approver: 'owner',
      settings: {},
    });

    const updated = await savePlan(service, {
      channelId: ch.id,
      types: nextTypes,
      salvage: 'manual',
    });

    expect(updated.outputPlan.salvage).toBe('manual');
    expect(
      updated.outputPlan.types.some(
        (t) => t.name === 'Sponsor Read' && t.step === 'script' && t.approver === 'owner',
      ),
    ).toBe(true);
    expect(updated.outputPlan.types.find((t) => t.kind === 'script')?.approver).toBe('agent');
    expect(updated.outputPlan.types.some((t) => t.kind === 'shorts')).toBe(false);
    expect(updated.planValidation.valid).toBe(true);
  });

  it('[REQ-channel-007] exposes plan validation problems when prerequisites fail or AI fields lack a Fields output', async () => {
    const { service } = createMocks();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });

    const broken = await savePlan(service, {
      channelId: ch.id,
      types: [
        {
          id: 'o1',
          name: 'Series plan',
          kind: 'series-plan',
          step: 'topic',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
        {
          id: 'o2',
          name: 'Script',
          kind: 'script',
          step: 'script',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
      ],
    });

    expect(broken.planValidation.valid).toBe(false);
    expect(broken.planValidation.refusal).toBe('Script needs Fact sheet');

    const fresh = await service.createChannel({ name: 'AI Fields', niche: 'finance' });
    const withAiField = await saveDefinitions(service, {
      channelId: fresh.id,
      level: 'episode',
      definitions: [
        {
          label: 'Hook',
          kind: 'text',
          filledBy: 'ai',
          instruction: 'Write a hook',
          givenTo: [],
        },
      ],
    });
    expect(withAiField.planValidation.valid).toBe(false);
    expect(withAiField.planValidation.problems.map((p) => p.message)).toContain(
      'Episode fields are filled by an agent, but no Fields output fills them. Add a Fields output after Topic.',
    );
  });

  it('[REQ-channel-008.S1][REQ-channel-008.S2] toggles per-step review map and activates full-vibe mode when all steps are auto', async () => {
    const { service } = createMocks();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });

    const afterScriptAuto = await service.setStepReview({
      channelId: ch.id,
      step: 'script',
      mode: 'auto',
    });
    const scriptOutputs = afterScriptAuto.outputPlan.types.filter((t) => t.step === 'script');
    expect(scriptOutputs.every((t) => t.approver === 'agent')).toBe(true);
    expect(afterScriptAuto.reviewMap.steps.find((s) => s.step === 'script')).toMatchObject({
      mode: 'auto',
      ownerApprovedCount: 0,
    });

    for (const step of ['topic', 'investigation', 'material', 'assembly'] as const) {
      await service.setStepReview({ channelId: ch.id, step, mode: 'auto' });
    }

    const fullAuto = await service.getChannel({ channelId: ch.id });
    expect(fullAuto.reviewMap.fullVibe).toBe(true);
    expect(fullAuto.outputPlan.types.every((t) => t.approver === 'agent')).toBe(true);

    const summaries = await service.listChannels();
    expect(summaries[0]?.ownerGateCount).toBe(0);
    expect(summaries[0]?.fullVibe).toBe(true);
  });

  it('[REQ-channel-009.S1] defines custom fields with deduplicated slug keys and validates constraints', async () => {
    const { service } = createMocks();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });

    const afterChannel = await saveDefinitions(service, {
      channelId: ch.id,
      level: 'channel',
      definitions: [
        {
          label: 'Viewer Segment',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Who watches',
          givenTo: [],
        },
      ],
    });
    expect(
      afterChannel.fieldDefinitions.find((d) => d.level === 'channel' && d.label === 'Viewer Segment')
        ?.key,
    ).toBe('viewer-segment');

    const afterSeries = await saveDefinitions(service, {
      channelId: ch.id,
      level: 'series',
      definitions: [
        {
          label: 'Viewer Segment',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Series focus',
          givenTo: [],
        },
      ],
    });
    const seriesDef = afterSeries.fieldDefinitions.find(
      (d) => d.level === 'series' && d.label === 'Viewer Segment',
    );
    expect(seriesDef?.key).toBe('viewer-segment-2');

    await expect(
      saveDefinitions(service, {
        channelId: ch.id,
        level: 'channel',
        definitions: [
          {
            label: 'Bad AI',
            kind: 'text',
            filledBy: 'ai',
            instruction: '',
            givenTo: [],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(InvalidFieldDefinitionError);
  });

  it('[REQ-channel-010] soft-removes a field without losing stored values and restores it cleanly', async () => {
    const { service } = createMocks();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });

    await saveDefinitions(service, {
      channelId: ch.id,
      level: 'channel',
      definitions: [
        {
          label: 'Tagline',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    await service.setFieldValues({
      channelId: ch.id,
      level: 'channel',
      entityId: ch.id,
      values: { tagline: 'Follow the money' },
    });

    const removed = await saveDefinitions(service, {
      channelId: ch.id,
      level: 'channel',
      definitions: [],
    });
    expect(removed.fieldDefinitions.find((d) => d.key === 'tagline')?.removed).toBe(true);

    const restored = await saveDefinitions(service, {
      channelId: ch.id,
      level: 'channel',
      definitions: [
        {
          key: 'tagline',
          label: 'Channel Tagline',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    expect(restored.fieldDefinitions.find((d) => d.key === 'tagline')).toMatchObject({
      label: 'Channel Tagline',
      removed: false,
    });

    const values = await service.getFieldValues({
      channelId: ch.id,
      level: 'channel',
      entityId: ch.id,
    });
    expect(values.values).toEqual({ tagline: 'Follow the money' });
  });

  it('[REQ-channel-011.S2] fills, clears, and validates custom field values across channel and episode entities', async () => {
    const { service } = createMocks();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });

    await saveDefinitions(service, {
      channelId: ch.id,
      level: 'channel',
      definitions: [
        {
          label: 'Voice Tone',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    await saveDefinitions(service, {
      channelId: ch.id,
      level: 'episode',
      definitions: [
        {
          label: 'Stock Tickers',
          kind: 'lines',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });

    await service.setFieldValues({
      channelId: ch.id,
      level: 'channel',
      entityId: ch.id,
      values: { 'voice-tone': 'Dry, analytical' },
    });
    await service.setFieldValues({
      channelId: ch.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': ['NVDA', 'MSFT'] },
    });

    expect(
      (
        await service.getFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
        })
      ).values,
    ).toEqual({ 'stock-tickers': ['NVDA', 'MSFT'] });

    await service.setFieldValues({
      channelId: ch.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': null },
    });
    expect(
      (
        await service.getFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
        })
      ).values,
    ).toEqual({});

    await expect(
      service.setFieldValues({
        channelId: ch.id,
        level: 'episode',
        entityId: 'ep_1',
        values: { 'key-tickers': 'NVDA' },
      }),
    ).rejects.toBeInstanceOf(InvalidFieldValueError);
  });
});
