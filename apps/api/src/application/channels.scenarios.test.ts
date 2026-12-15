import {
  countSentences,
  LEAN_DESCRIPTION_ERROR,
  LeanDescriptionSchema,
  type ChannelDetail,
  type FieldDefinition,
  type FieldDefinitionInput,
  type OutputPlan,
  type OutputType,
  type SetFieldDefinitionsInput,
  type UpdateOutputPlanInput,
} from '@aio/contract';
import { describe, expect, it, vi } from 'vitest';
import {
  ChannelNotFoundError,
  InvalidChannelInputError,
  InvalidFieldDefinitionError,
  OutputPlanChangedError,
  validateLeanDescription,
} from '../domain/channel.js';
import { mergeFieldDefinitions, projectGivenCustomFields } from '../domain/custom-fields.js';
import type { ChannelRepository } from '../domain/ports.js';
import { saveDefinitions, savePlan } from '../testing/channel-saves.js';
import { createInMemoryChannels } from '../testing/in-memory-channels.js';

const LEAN_ACCEPTED = [
  'The S&P 500 fell 2.5% on Friday. Bonds rallied.',
  'Rates rose 0.25 pts. CPI hit 3.1%. Gold at 2,400.50.',
  'U.S. CPI hit 3.1% vs. 2.9% expected. Core PCE was 2.8%. Fed held at 5.25%.',
  'Covers S&P 500, e.g. Apple Inc. filings, in plain English.',
];
const LEAN_REJECTED = [
  'CPI hit 3.1%. PCE hit 2.8%. GDP grew 2.1%. Jobs beat.',
  'Up? Down! Flat. Again.',
  'They said "buy." We said "sell." Rates fell. Then rose.',
  'Wait… Rates fell. Then rose. Again.',
  'Wait... Rates fell. Then rose. Again.',
];

function byKind(detail: ChannelDetail, kind: OutputType['kind']): OutputType {
  const found = detail.outputPlan.types.find((t) => t.kind === kind);
  if (!found) throw new Error(`no ${kind}`);
  return found;
}

async function financeChannel(name = 'Anon Analyst') {
  const ctx = createInMemoryChannels();
  const channel = await ctx.service.createChannel({ name, niche: 'finance' });
  return { ...ctx, channel };
}

describe('REQ-channel-001 create channel', () => {
  it('[REQ-channel-001.S1] creates a finance channel from the preset with a trimmed name', async () => {
    const { service } = createInMemoryChannels();
    const created = await service.createChannel({
      name: '  Anon Analyst ',
      niche: 'finance',
      description: 'Plain-English breakdowns of public filings and market mechanics.',
    });
    const stored = await service.getChannel({ channelId: created.id });
    expect(stored.name).toBe('Anon Analyst');
    expect(stored.niche).toBe('finance');
    expect(stored.language).toBe('English');
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(new Set(stored.outputPlan.types.map((t) => t.id)).size).toBe(14);
    expect(stored.planValidation).toMatchObject({ valid: true, refusal: null });
  });

  it('[REQ-channel-001.S3] a blank name creates nothing', async () => {
    const { service } = createInMemoryChannels();
    await service.createChannel({ name: 'Existing', niche: 'custom' });
    await expect(service.createChannel({ name: '   ', niche: 'finance' })).rejects.toThrow(
      'Channel name is required',
    );
    const list = await service.listChannels();
    expect(list.map((c) => c.name)).toEqual(['Existing']);
  });

  it('[REQ-channel-001.S4] two finance channels never share output-type ids', async () => {
    const { service } = createInMemoryChannels();
    const a = await service.createChannel({ name: 'A', niche: 'finance' });
    const b = await service.createChannel({ name: 'B', niche: 'finance' });
    const idsA = new Set(a.outputPlan.types.map((t) => t.id));
    expect(b.outputPlan.types.filter((t) => idsA.has(t.id))).toEqual([]);
  });
});

describe('REQ-channel-002 lean description and metadata', () => {
  it('[REQ-channel-002.S1] updates name, language and description, trimmed, and advances updatedAt', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    advanceTime(5_000);
    await service.updateChannel({
      channelId: channel.id,
      name: 'Macro Brief ',
      language: 'English',
      description: 'Weekly macro explainers. Built from primary filings.',
    });
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.name).toBe('Macro Brief');
    expect(stored.language).toBe('English');
    expect(stored.description).toBe('Weekly macro explainers. Built from primary filings.');
    expect(Date.parse(stored.updatedAt)).toBeGreaterThan(Date.parse(channel.updatedAt));
  });

  it('[REQ-channel-002.S2] decimals and abbreviations are not sentence ends', async () => {
    expect(LEAN_ACCEPTED.map(countSentences)).toEqual([2, 3, 3, 1]);
    const { service, channel } = await financeChannel();
    for (const description of LEAN_ACCEPTED) {
      const updated = await service.updateChannel({ channelId: channel.id, description });
      expect(updated.description).toBe(description);
    }
  });

  it('[REQ-channel-002.S3] four or more sentences are rejected and nothing changes', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    await service.updateChannel({ channelId: channel.id, description: 'Short.' });
    const before = await service.getChannel({ channelId: channel.id });
    for (const description of LEAN_REJECTED) {
      advanceTime(1_000);
      await expect(
        service.updateChannel({ channelId: channel.id, description }),
        description,
      ).rejects.toThrow(LEAN_DESCRIPTION_ERROR);
      const after = await service.getChannel({ channelId: channel.id });
      expect(after, description).toEqual(before);
    }
  });

  it('[REQ-channel-002.S4] a description over 500 characters is rejected, 500 is accepted', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    const before = await service.getChannel({ channelId: channel.id });
    const tooLong = `${'a'.repeat(500)}.`;
    expect(tooLong.length).toBe(501);
    advanceTime(1_000);
    await expect(
      service.updateChannel({ channelId: channel.id, description: tooLong }),
    ).rejects.toThrow(LEAN_DESCRIPTION_ERROR);
    expect(await service.getChannel({ channelId: channel.id })).toEqual(before);

    const exact = `${'a'.repeat(499)}.`;
    const updated = await service.updateChannel({ channelId: channel.id, description: exact });
    expect(updated.description).toHaveLength(500);
  });

  it('[REQ-channel-002.S5] a partial update leaves other fields alone', async () => {
    const { service, channel } = await financeChannel();
    await service.updateChannel({ channelId: channel.id, description: 'Filings explained.' });
    await service.updateChannel({ channelId: channel.id, language: 'German' });
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored).toMatchObject({
      name: 'Anon Analyst',
      description: 'Filings explained.',
      language: 'German',
    });
  });

  it('[REQ-channel-002.S6] every operation on a nonexistent channel fails with ChannelNotFoundError', async () => {
    const { service, channels, fieldValues } = createInMemoryChannels();
    const channelId = 'ch_missing';
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['get', () => service.getChannel({ channelId })],
      ['update', () => service.updateChannel({ channelId, name: 'X' })],
      ['delete', () => service.deleteChannel({ channelId })],
      [
        'updateOutputPlan',
        () =>
          service.updateOutputPlan({
            channelId,
            types: [],
            basePlan: { types: [], salvage: 'ai' },
          }),
      ],
      ['setStepReview', () => service.setStepReview({ channelId, step: 'script', mode: 'auto' })],
      [
        'setFieldDefinitions',
        () =>
          service.setFieldDefinitions({
            channelId,
            level: 'episode',
            definitions: [],
            baseDefinitions: [],
          }),
      ],
      [
        'getFieldValues',
        () => service.getFieldValues({ channelId, level: 'episode', entityId: 'ep_1' }),
      ],
      [
        'setFieldValues',
        () => service.setFieldValues({ channelId, level: 'episode', entityId: 'ep_1', values: {} }),
      ],
    ];
    for (const [name, call] of calls) {
      await expect(call(), name).rejects.toBeInstanceOf(ChannelNotFoundError);
    }
    expect(channels.size).toBe(0);
    expect(fieldValues.size).toBe(0);
  });

  it('[REQ-channel-002.S7] web schema and API accept exactly the same descriptions', () => {
    for (const description of [...LEAN_ACCEPTED, ...LEAN_REJECTED]) {
      const web = LeanDescriptionSchema.safeParse(description).success;
      let api = true;
      try {
        validateLeanDescription(description);
      } catch {
        api = false;
      }
      expect({ description, web }).toEqual({ description, web: api });
    }
  });
});

describe('REQ-channel-003 delete', () => {
  it('[REQ-channel-003.S3] deleting a nonexistent channel is Not Found and changes nothing', async () => {
    const { service, channel } = await financeChannel();
    const before = await service.getChannel({ channelId: channel.id });
    await expect(service.deleteChannel({ channelId: 'ch_missing' })).rejects.toBeInstanceOf(
      ChannelNotFoundError,
    );
    expect(await service.getChannel({ channelId: channel.id })).toEqual(before);
  });
});

describe('REQ-channel-004 steps and kinds', () => {
  it('[REQ-channel-004.S3] a rejected plan leaves the channel unchanged', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    advanceTime(1_000);
    const types = [
      ...channel.outputPlan.types.filter((t) => t.kind !== 'shorts'),
      { ...byKind(channel, 'video'), id: undefined, name: 'Early Video', step: 'topic' as const },
    ];
    await expect(
      savePlan(service, { channelId: channel.id, types, salvage: 'manual' }),
    ).rejects.toThrow(/assembly/);
    const after = await service.getChannel({ channelId: channel.id });
    expect(after.outputPlan).toEqual(channel.outputPlan);
    expect(after.updatedAt).toBe(channel.updatedAt);
  });
});

describe('REQ-channel-005 finance preset', () => {
  it('[REQ-channel-005.S2] channels do not share the preset objects', async () => {
    const { service } = createInMemoryChannels();
    const a = await service.createChannel({ name: 'A', niche: 'finance' });
    const b = await service.createChannel({ name: 'B', niche: 'finance' });
    const defaultBrief = byKind(b, 'script').brief;
    const defaultChecklist = [...byKind(b, 'voice-over').checklist];

    await savePlan(service, {
      channelId: a.id,
      types: a.outputPlan.types.map((t) =>
        t.kind === 'script'
          ? { ...t, brief: 'Changed' }
          : t.kind === 'voice-over'
            ? { ...t, checklist: ['Only item'] }
            : t,
      ),
    });

    const bAfter = await service.getChannel({ channelId: b.id });
    expect(byKind(bAfter, 'script').brief).toBe(defaultBrief);
    expect(byKind(bAfter, 'voice-over').checklist).toEqual(defaultChecklist);
    const c = await service.createChannel({ name: 'C', niche: 'finance' });
    expect(byKind(c, 'script').brief).toBe(defaultBrief);
    expect(byKind(c, 'voice-over').checklist).toEqual(defaultChecklist);
  });
});

describe('REQ-channel-006 manage output types', () => {
  it('[REQ-channel-006.S1] adds a document output under a new id and keeps old ids', async () => {
    const { service, channel } = await financeChannel();
    const script = byKind(channel, 'script');
    const oldIds = new Set(channel.outputPlan.types.map((t) => t.id));
    await savePlan(service, {
      channelId: channel.id,
      salvage: 'manual',
      types: [
        ...channel.outputPlan.types.map((t) =>
          t.id === script.id ? { ...t, approver: 'agent' as const } : t,
        ),
        {
          name: 'Sponsor Read',
          kind: 'document',
          step: 'script',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
      ],
    });
    const stored = await service.getChannel({ channelId: channel.id });
    const sponsor = stored.outputPlan.types.find((t) => t.name === 'Sponsor Read');
    expect(sponsor).toMatchObject({ step: 'script', approver: 'owner', kind: 'document' });
    expect(oldIds.has(sponsor!.id)).toBe(false);
    expect(stored.outputPlan.types.find((t) => t.id === script.id)?.approver).toBe('agent');
    expect(stored.outputPlan.salvage).toBe('manual');
  });

  it('[REQ-channel-006.S3] reordering is stored as sent', async () => {
    const { service, channel } = await financeChannel();
    const types = [...channel.outputPlan.types];
    const a = types.findIndex((t) => t.name === 'Thumbnail A');
    const b = types.findIndex((t) => t.name === 'Thumbnail B');
    [types[a], types[b]] = [types[b]!, types[a]!];
    await savePlan(service, { channelId: channel.id, types });
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.outputPlan.types.map((t) => t.id)).toEqual(types.map((t) => t.id));
  });

  it('[REQ-channel-006.S4] duplicate output-type ids are rejected and nothing changes', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    const shorts = byKind(channel, 'shorts');
    advanceTime(1_000);
    await expect(
      savePlan(service, {
        channelId: channel.id,
        types: [...channel.outputPlan.types, { ...shorts }],
      }),
    ).rejects.toThrow(`Output ${shorts.id} listed twice`);
    const after = await service.getChannel({ channelId: channel.id });
    expect(after.outputPlan).toEqual(channel.outputPlan);
    expect(after.updatedAt).toBe(channel.updatedAt);
  });

  it('[REQ-channel-006.S5] omitted salvage keeps the stored mode', async () => {
    const { service, channel } = await financeChannel();
    await savePlan(service, {
      channelId: channel.id,
      types: channel.outputPlan.types,
      salvage: 'manual',
    });
    await savePlan(service, { channelId: channel.id, types: channel.outputPlan.types });
    expect((await service.getChannel({ channelId: channel.id })).outputPlan.salvage).toBe('manual');
  });
});

describe('REQ-channel-007 plan validation', () => {
  it('[REQ-channel-007.S2] an invalid plan is stored and reports the missing prerequisite', async () => {
    const { service, channel } = await financeChannel();
    const types = channel.outputPlan.types.filter(
      (t) => t.kind === 'series-plan' || t.kind === 'script',
    );
    const saved = await savePlan(service, { channelId: channel.id, types });
    expect(saved.planValidation.valid).toBe(false);
    expect(saved.planValidation.problems.map((p) => p.message)).toContain(
      'Script needs Fact sheet',
    );
    expect(saved.planValidation.refusal).toBe('Script needs Fact sheet');
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.outputPlan.types.map((t) => t.id)).toEqual(types.map((t) => t.id));
  });

  it('[REQ-channel-007.S5] an invalid plan never shows as ready on get or list', async () => {
    const { service, channel } = await financeChannel();
    await savePlan(service, {
      channelId: channel.id,
      types: channel.outputPlan.types.filter((t) => t.kind !== 'fact-sheet'),
    });
    const detail = await service.getChannel({ channelId: channel.id });
    expect(detail.planValidation.valid).toBe(false);
    const [summary] = await service.listChannels();
    expect(summary?.planValid).toBe(false);
    expect(summary?.planRefusal).toBe(detail.planValidation.refusal);
    expect(summary?.planRefusal).toMatch(/needs Fact sheet/);
  });
});

describe('REQ-channel-008 review map', () => {
  it('[REQ-channel-008.S3] toggling one step leaves every other output type untouched', async () => {
    const { service, channel } = await financeChannel();
    const after = await service.setStepReview({
      channelId: channel.id,
      step: 'script',
      mode: 'auto',
    });
    for (const before of channel.outputPlan.types) {
      const now = after.outputPlan.types.find((t) => t.id === before.id);
      if (before.step === 'script') {
        expect(now).toEqual({ ...before, approver: 'agent' });
      } else {
        expect(now).toEqual(before);
      }
    }

    const custom = await service.createChannel({ name: 'Lab', niche: 'custom' });
    const withSeries = await savePlan(service, {
      channelId: custom.id,
      types: [{ ...byKind(channel, 'series-plan'), id: undefined }],
    });
    const modes = Object.fromEntries(withSeries.reviewMap.steps.map((s) => [s.step, s.mode]));
    expect(modes).toEqual({
      topic: 'owner',
      investigation: 'auto',
      script: 'auto',
      material: 'auto',
      assembly: 'auto',
    });
  });
});

describe('REQ-channel-009 field definitions', () => {
  it('[REQ-channel-009.S2] AI-filled channel field is rejected and nothing changes', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    const withField = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'channel',
      definitions: [
        { label: 'Tagline', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
    });
    advanceTime(1_000);
    await expect(
      saveDefinitions(service, {
        channelId: channel.id,
        level: 'channel',
        definitions: [
          { label: 'Tagline', kind: 'text', filledBy: 'ai', instruction: '', givenTo: [] },
        ],
      }),
    ).rejects.toThrow('Channel fields are filled by you');
    const after = await service.getChannel({ channelId: channel.id });
    expect(after.fieldDefinitions).toEqual(withField.fieldDefinitions);
    expect(after.updatedAt).toBe(withField.updatedAt);
  });

  it('[REQ-channel-009.S3] unknown givenTo id is rejected and nothing changes', async () => {
    const { service, channel } = await financeChannel();
    await expect(
      saveDefinitions(service, {
        channelId: channel.id,
        level: 'episode',
        definitions: [
          {
            label: 'Hook',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: ['nonexistent-output-id'],
          },
        ],
      }),
    ).rejects.toThrow('No output nonexistent-output-id');
    expect((await service.getChannel({ channelId: channel.id })).fieldDefinitions).toEqual(
      channel.fieldDefinitions,
    );
  });

  it('[REQ-channel-009.S4] a payload listing one key twice is rejected and nothing changes', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    const field = (label: string, key?: string) => ({
      ...(key ? { key } : {}),
      label,
      kind: 'text' as const,
      filledBy: 'owner' as const,
      instruction: '',
      givenTo: [],
    });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook'), field('Old Hook')],
    });
    const seeded = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook', 'hook')],
    });
    expect(seeded.fieldDefinitions.find((d) => d.key === 'old-hook')?.removed).toBe(true);

    for (const key of ['hook', 'old-hook', 'fresh']) {
      advanceTime(1_000);
      await expect(
        saveDefinitions(service, {
          channelId: channel.id,
          level: 'episode',
          definitions: [field('Hook', key), field('Hook copy', key)],
        }),
        key,
      ).rejects.toThrow(`Field ${key} listed twice`);
      const after = await service.getChannel({ channelId: channel.id });
      expect(after.fieldDefinitions, key).toEqual(seeded.fieldDefinitions);
      expect(after.updatedAt, key).toBe(seeded.updatedAt);
    }
  });
});

describe('REQ-channel-010 soft-remove and restore', () => {
  it('[REQ-channel-010.S1] remove twice keeps values, restore brings them back', async () => {
    const { service, channel } = await financeChannel();
    const base = {
      kind: 'text' as const,
      filledBy: 'owner' as const,
      instruction: '',
      givenTo: [],
    };
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'channel',
      definitions: [{ ...base, label: 'Tagline' }],
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'channel',
      entityId: channel.id,
      values: { tagline: 'Follow the money' },
    });
    for (let i = 0; i < 2; i += 1) {
      const removed = await saveDefinitions(service, {
        channelId: channel.id,
        level: 'channel',
        definitions: [],
      });
      expect(removed.fieldDefinitions.find((d) => d.key === 'tagline')?.removed).toBe(true);
      const values = await service.getFieldValues({
        channelId: channel.id,
        level: 'channel',
        entityId: channel.id,
      });
      expect(values.values).toEqual({ tagline: 'Follow the money' });
    }
    const restored = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'channel',
      definitions: [{ ...base, key: 'tagline', label: 'Channel Tagline' }],
    });
    expect(restored.fieldDefinitions.find((d) => d.key === 'tagline')).toMatchObject({
      removed: false,
      label: 'Channel Tagline',
    });
    const values = await service.getFieldValues({
      channelId: channel.id,
      level: 'channel',
      entityId: channel.id,
    });
    expect(values.values).toEqual({ tagline: 'Follow the money' });
  });

  it('[REQ-channel-010.S2] renaming keeps the key and the value', async () => {
    const { service, channel } = await financeChannel();
    const base = {
      kind: 'lines' as const,
      filledBy: 'owner' as const,
      instruction: '',
      givenTo: [],
    };
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [{ ...base, label: 'Stock Tickers' }],
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': ['NVDA'] },
    });
    const renamed = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [{ ...base, key: 'stock-tickers', label: 'Tickers' }],
    });
    expect(renamed.fieldDefinitions.filter((d) => d.level === 'episode')).toContainEqual(
      expect.objectContaining({ key: 'stock-tickers', label: 'Tickers', removed: false }),
    );
    const values = await service.getFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
    });
    expect(values.values).toEqual({ 'stock-tickers': ['NVDA'] });
  });

  it('[REQ-channel-010.S3] saving one level leaves other levels alone', async () => {
    const { service, channel } = await financeChannel();
    const base = {
      kind: 'text' as const,
      filledBy: 'owner' as const,
      instruction: '',
      givenTo: [],
    };
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'channel',
      definitions: [{ ...base, label: 'Tagline' }],
    });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'series',
      definitions: [
        { ...base, label: 'Arc' },
        { ...base, label: 'Gone' },
      ],
    });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'series',
      definitions: [{ ...base, key: 'arc', label: 'Arc' }],
    });
    const before = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [{ ...base, label: 'Hook' }],
    });
    const after = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [],
    });
    const notEpisode = (d: { level: string }) => d.level !== 'episode';
    expect(after.fieldDefinitions.filter(notEpisode)).toEqual(
      before.fieldDefinitions.filter(notEpisode),
    );
    expect(before.fieldDefinitions.find((d) => d.key === 'gone')?.removed).toBe(true);
    expect(after.fieldDefinitions.find((d) => d.key === 'hook')?.removed).toBe(true);
  });
});

describe('REQ-channel-011 field values', () => {
  async function withEpisodeFields() {
    const ctx = await financeChannel();
    const base = { filledBy: 'owner' as const, instruction: '', givenTo: [] };
    await saveDefinitions(ctx.service, {
      channelId: ctx.channel.id,
      level: 'channel',
      definitions: [{ ...base, label: 'Voice Tone', kind: 'text' }],
    });
    await saveDefinitions(ctx.service, {
      channelId: ctx.channel.id,
      level: 'episode',
      definitions: [
        { ...base, label: 'Stock Tickers', kind: 'lines' },
        { ...base, label: 'Angle', kind: 'text' },
      ],
    });
    return ctx;
  }

  it('[REQ-channel-011.S1] fills and clears values and leaves unnamed keys alone', async () => {
    const { service, channel } = await withEpisodeFields();
    await service.setFieldValues({
      channelId: channel.id,
      level: 'channel',
      entityId: channel.id,
      values: { 'voice-tone': 'Dry, analytical' },
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': ['NVDA', 'MSFT'], angle: 'Margins' },
    });
    const get = (level: 'channel' | 'episode', entityId: string) =>
      service.getFieldValues({ channelId: channel.id, level, entityId }).then((r) => r.values);
    expect(await get('channel', channel.id)).toEqual({ 'voice-tone': 'Dry, analytical' });
    expect(await get('episode', 'ep_1')).toEqual({
      'stock-tickers': ['NVDA', 'MSFT'],
      angle: 'Margins',
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': null },
    });
    expect(await get('episode', 'ep_1')).toEqual({ angle: 'Margins' });
  });

  it('[REQ-channel-011.S3] a patch with one bad key stores nothing', async () => {
    const { service, channel } = await withEpisodeFields();
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { angle: 'Margins' },
    });
    await expect(
      service.setFieldValues({
        channelId: channel.id,
        level: 'episode',
        entityId: 'ep_1',
        values: { angle: 'Costs', 'stock-tickers': 'NVDA' },
      }),
    ).rejects.toThrow('Stock Tickers takes lines');
    const stored = await service.getFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
    });
    expect(stored.values).toEqual({ angle: 'Margins' });
  });

  it('[REQ-channel-011.S4] a removed field takes no value', async () => {
    const { service, channel } = await withEpisodeFields();
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [
        {
          key: 'key-tickers',
          label: 'Key Tickers',
          kind: 'lines',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    await expect(
      service.setFieldValues({
        channelId: channel.id,
        level: 'episode',
        entityId: 'ep_1',
        values: { angle: 'Costs' },
      }),
    ).rejects.toThrow('No field angle');
    const stored = await service.getFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
    });
    expect(stored.values).toEqual({});
  });
});

describe('REQ-channel-012 projection', () => {
  it('[REQ-channel-012.S2] blank values are left out of the projection', () => {
    const def = (key: string, label: string, kind: 'text' | 'lines') => ({
      key,
      label,
      level: 'episode' as const,
      kind,
      filledBy: 'owner' as const,
      instruction: '',
      givenTo: [],
      removed: false,
    });
    expect(
      projectGivenCustomFields(
        [def('audience', 'Audience', 'text'), def('tickers', 'Tickers', 'lines')],
        'episode',
        { audience: '   ', tickers: ['', '  '] },
        ['out_script'],
      ),
    ).toBeUndefined();
  });
});

describe('REQ-channel-020 removing output types fields are given to', () => {
  it('[REQ-channel-020.S3] a field given only to removed outputs is soft-removed, not widened', async () => {
    const { service, channel } = await financeChannel();
    const shorts = byKind(channel, 'shorts');
    const script = byKind(channel, 'script');
    const base = { kind: 'text' as const, filledBy: 'owner' as const, instruction: '' };
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [
        { ...base, label: 'Shorts Hook', givenTo: [shorts.id] },
        { ...base, label: 'Old Hook', givenTo: [shorts.id] },
      ],
    });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [{ ...base, key: 'shorts-hook', label: 'Shorts Hook', givenTo: [shorts.id] }],
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'shorts-hook': 'Ask a question' },
    });

    const after = await savePlan(service, {
      channelId: channel.id,
      types: channel.outputPlan.types.filter((t) => t.id !== shorts.id),
    });

    const shortsHook = after.fieldDefinitions.find((d) => d.key === 'shorts-hook');
    const oldHook = after.fieldDefinitions.find((d) => d.key === 'old-hook');
    expect(oldHook).toMatchObject({ removed: true, givenTo: [] });
    // N1: never active with givenTo [] (that would mean "given to all")
    expect(shortsHook).toMatchObject({ removed: true, givenTo: [] });

    const values = await service.getFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
    });
    expect(values.values).toEqual({ 'shorts-hook': 'Ask a question' });
    for (const remaining of after.outputPlan.types) {
      const projected = projectGivenCustomFields(after.fieldDefinitions, 'episode', values.values, [
        remaining.id,
      ]);
      expect(projected?.['Shorts Hook'], remaining.name).toBeUndefined();
    }
    expect(script.id).toBeTruthy();
  });
});

describe('REQ-channel-031 custom-field presets per niche', () => {
  it('[REQ-channel-031.S1] listPresets returns custom-field presets for finance and custom niches', () => {
    const { service } = createInMemoryChannels();
    const result = service.listPresets();
    const finance = result.presets.find((p) => p.id === 'finance') as
      (Record<string, unknown> & { fields?: Array<Record<string, unknown>> }) | undefined;
    const custom = result.presets.find((p) => p.id === 'custom') as
      (Record<string, unknown> & { fields?: Array<Record<string, unknown>> }) | undefined;

    expect(finance?.fields).toHaveLength(8);
    expect(finance?.fields?.filter((f) => f.level === 'channel')).toHaveLength(3);
    expect(finance?.fields?.filter((f) => f.level === 'series')).toHaveLength(2);
    expect(finance?.fields?.filter((f) => f.level === 'episode')).toHaveLength(3);
    expect(finance?.fields?.every((f) => f.filledBy === 'owner')).toBe(true);

    expect(custom?.fields).toHaveLength(4);
    expect(custom?.fields?.filter((f) => f.level === 'channel')).toHaveLength(2);
    expect(custom?.fields?.filter((f) => f.level === 'series')).toHaveLength(1);
    expect(custom?.fields?.filter((f) => f.level === 'episode')).toHaveLength(1);
    expect(custom?.fields?.every((f) => f.filledBy === 'owner')).toBe(true);
  });

  it('[REQ-channel-031.S2] creating a channel seeds its niche custom-field preset without sharing objects', async () => {
    const { service } = createInMemoryChannels();
    const finance = await service.createChannel({ name: 'Macro Brief', niche: 'finance' });
    expect(finance.planValidation.valid).toBe(true);
    expect(finance.fieldDefinitions.map((d) => [d.level, d.key, d.label])).toEqual([
      ['channel', 'target-audience', 'Target audience'],
      ['channel', 'disclaimer-tagline', 'Disclaimer tagline'],
      ['channel', 'house-tone', 'House tone'],
      ['series', 'core-thesis', 'Core thesis'],
      ['series', 'key-tickers', 'Key tickers'],
      ['episode', 'episode-angle', 'Episode angle'],
      ['episode', 'primary-sources', 'Primary sources'],
      ['episode', 'key-numbers', 'Key numbers'],
    ]);
    expect(
      finance.fieldDefinitions.every(
        (d) => d.filledBy === 'owner' && d.givenTo.length === 0 && d.removed === false,
      ),
    ).toBe(true);

    const custom = await service.createChannel({ name: 'Lab Channel', niche: 'custom' });
    expect(custom.fieldDefinitions.map((d) => [d.level, d.key, d.label])).toEqual([
      ['channel', 'target-audience', 'Target audience'],
      ['channel', 'house-tone', 'House tone'],
      ['series', 'series-premise', 'Series premise'],
      ['episode', 'episode-focus', 'Episode focus'],
    ]);
    expect(
      custom.fieldDefinitions.every(
        (d) => d.filledBy === 'owner' && d.givenTo.length === 0 && d.removed === false,
      ),
    ).toBe(true);

    // Preset objects are not shared across channels (like REQ-channel-005.S2).
    const other = await service.createChannel({ name: 'Second Finance', niche: 'finance' });
    await saveDefinitions(service, {
      channelId: finance.id,
      level: 'channel',
      definitions: [],
    });
    const otherAfter = await service.getChannel({ channelId: other.id });
    expect(otherAfter.fieldDefinitions.every((d) => d.removed === false)).toBe(true);
  });

  it('[REQ-channel-031.S3] setFieldDefinitions with baseDefinitions CAS restores soft-removed preset fields without duplicates', async () => {
    const { service } = createInMemoryChannels();
    const finance = await service.createChannel({ name: 'Macro Brief', niche: 'finance' });
    const channelBase = finance.fieldDefinitions.filter((d) => d.level === 'channel');
    const withoutHouseTone = channelBase
      .filter((d) => d.key !== 'house-tone')
      .map(({ level: _level, removed: _removed, ...rest }) => rest);

    const afterRemove = await service.setFieldDefinitions({
      channelId: finance.id,
      level: 'channel',
      definitions: withoutHouseTone,
      baseDefinitions: channelBase,
    });
    expect(afterRemove.fieldDefinitions.find((d) => d.key === 'house-tone')?.removed).toBe(true);

    const removedBase = afterRemove.fieldDefinitions.filter((d) => d.level === 'channel');
    const presets = service.listPresets().presets.find((p) => p.id === 'finance') as
      | {
          fields?: Array<{
            level: string;
            label: string;
            kind: 'text' | 'lines';
            filledBy: 'owner' | 'ai';
            instruction: string;
            givenTo: string[];
          }>;
        }
      | undefined;
    const presetChannelFields = (presets?.fields ?? [])
      .filter((f) => f.level === 'channel')
      .map((f) => ({
        key: f.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        label: f.label,
        kind: f.kind,
        filledBy: f.filledBy,
        instruction: f.instruction,
        givenTo: f.givenTo,
      }));

    const restored = await service.setFieldDefinitions({
      channelId: finance.id,
      level: 'channel',
      definitions: presetChannelFields,
      baseDefinitions: removedBase,
    });
    const channelDefs = restored.fieldDefinitions.filter((d) => d.level === 'channel');
    expect(channelDefs.find((d) => d.key === 'house-tone')?.removed).toBe(false);
    expect(channelDefs.filter((d) => d.key === 'target-audience')).toHaveLength(1);
    expect(channelDefs).toHaveLength(3);
  });
});

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };
const outcome = <T>(p: Promise<T>): Promise<Outcome<T>> =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

function field(label: string, extra: Partial<FieldDefinitionInput> = {}): FieldDefinitionInput {
  return { label, kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], ...extra };
}

const asInput = (d: FieldDefinition): FieldDefinitionInput => ({
  key: d.key,
  label: d.label,
  kind: d.kind,
  filledBy: d.filledBy,
  instruction: d.instruction,
  givenTo: [...d.givenTo],
});

const levelOf = (d: ChannelDetail, level: string) =>
  d.fieldDefinitions.filter((x) => x.level === level);

function observe(repo: ChannelRepository) {
  const r = repo as Required<ChannelRepository>;
  return {
    update: vi.spyOn(r, 'update'),
    updateOutputPlan: vi.spyOn(r, 'updateOutputPlan'),
    setStepReview: vi.spyOn(r, 'setStepReview'),
    updateFieldDefinitions: vi.spyOn(r, 'updateFieldDefinitions'),
    setFieldValues: vi.spyOn(r, 'setFieldValues'),
  };
}
type Spies = ReturnType<typeof observe>;
const callCounts = (spies: Spies) =>
  Object.fromEntries(Object.entries(spies).map(([k, s]) => [k, s.mock.calls.length]));
const resetAll = (spies: Spies) => Object.values(spies).forEach((s) => s.mockClear());

describe('stale givenTo pruning when output types are removed', () => {
  it('[REQ-channel-020.S1] drops removed output type IDs from field definitions so saving that level succeeds', async () => {
    const { service } = createInMemoryChannels();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });
    const shorts = ch.outputPlan.types.find((t) => t.kind === 'shorts');
    const script = ch.outputPlan.types.find((t) => t.kind === 'script');
    expect(shorts).toBeDefined();
    expect(script).toBeDefined();

    await saveDefinitions(service, {
      channelId: ch.id,
      level: 'episode',
      definitions: [
        {
          label: 'Clip Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [shorts!.id, script!.id],
        },
      ],
    });

    const afterRemoveOutput = await savePlan(service, {
      channelId: ch.id,
      types: ch.outputPlan.types.filter((t) => t.id !== shorts!.id),
    });

    const epField = afterRemoveOutput.fieldDefinitions.find((d) => d.key === 'clip-hook');
    expect(epField?.givenTo).toEqual([script!.id]);

    // Saving the episode level again (adding another field) must succeed without stale-ID errors
    const afterAddField = await saveDefinitions(service, {
      channelId: ch.id,
      level: 'episode',
      definitions: [
        {
          key: epField!.key,
          label: epField!.label,
          kind: epField!.kind,
          filledBy: epField!.filledBy,
          instruction: epField!.instruction,
          givenTo: epField!.givenTo,
        },
        {
          label: 'Key Stat',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    expect(
      afterAddField.fieldDefinitions.filter((d) => d.level === 'episode' && !d.removed),
    ).toHaveLength(2);
  });

  it('[REQ-channel-020.S2] strips pre-existing stale givenTo IDs in mergeFieldDefinitions instead of blocking', () => {
    const existing: FieldDefinition[] = [
      {
        key: 'clip-hook',
        label: 'Clip Hook',
        level: 'episode',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: ['deleted_out', 'out_script'],
        removed: false,
      },
    ];

    const merged = mergeFieldDefinitions(
      existing,
      'episode',
      [
        {
          key: 'clip-hook',
          label: 'Clip Hook Updated',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: ['deleted_out', 'out_script'],
        },
      ],
      new Set(['out_script']),
    );

    expect(merged[0]?.givenTo).toEqual(['out_script']);
    expect(merged[0]?.label).toBe('Clip Hook Updated');
  });
});

describe('REQ-channel-011 value patches (in memory)', () => {
  it('[REQ-channel-011.S5] clearing a value removes it from storage and the response is what is stored', async () => {
    const { service, channel } = await financeChannel();
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'channel',
      definitions: [field('Tagline'), field('Sign-off')],
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'channel',
      entityId: channel.id,
      values: { tagline: 'x', 'sign-off': 'y' },
    });

    const res = await service.setFieldValues({
      channelId: channel.id,
      level: 'channel',
      entityId: channel.id,
      values: { tagline: null },
    });

    const stored = await service.getFieldValues({
      channelId: channel.id,
      level: 'channel',
      entityId: channel.id,
    });
    // M2 / N4: the key is gone from storage, not only from the response.
    expect(stored.values).toEqual({ 'sign-off': 'y' });
    expect((await service.getChannel({ channelId: channel.id })).channelFieldValues).toEqual({
      'sign-off': 'y',
    });
    // M5: the response is the stored map.
    expect(res.values).toEqual(stored.values);
  });
});

describe('REQ-channel-020 plan saves and field definitions (in memory)', () => {
  it('[REQ-channel-020.S4] plan saves never duplicate field definitions', async () => {
    const { service, channel } = await financeChannel();
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'channel',
      definitions: [field('Tagline')],
    });
    const series = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'series',
      definitions: [field('Arc'), field('Old Arc')],
    });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'series',
      definitions: [asInput(levelOf(series, 'series').find((d) => d.key === 'arc')!)],
    });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const before = (await service.getChannel({ channelId: channel.id })).fieldDefinitions;
    expect(
      before
        .filter((d) => ['tagline', 'arc', 'old-arc', 'hook'].includes(d.key))
        .map((d) => [d.key, d.removed]),
    ).toEqual([
      ['tagline', false],
      ['arc', false],
      ['old-arc', true],
      ['hook', false],
    ]);

    for (const salvage of ['manual', 'ai'] as const) {
      const read = await service.getChannel({ channelId: channel.id });
      await service.updateOutputPlan({
        channelId: channel.id,
        types: read.outputPlan.types,
        salvage,
        basePlan: read.outputPlan,
      });
    }

    const after = await service.getChannel({ channelId: channel.id });
    expect(after.outputPlan.salvage).toBe('ai');
    expect(after.fieldDefinitions).toEqual(before);
    // N4: every key once.
    const keys = after.fieldDefinitions.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      levelOf(after, 'episode')
        .filter((d) => !d.removed)
        .map((d) => d.label),
    ).toEqual(['Hook']);
  });

  it('[REQ-channel-020.S7] removing the only output a field is given to leaves one removed definition', async () => {
    const { service, channel } = await financeChannel();
    const x = channel.outputPlan.types[0]!;
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook', { givenTo: [x.id] })],
    });
    const read = await service.getChannel({ channelId: channel.id });
    await service.updateOutputPlan({
      channelId: channel.id,
      types: read.outputPlan.types.slice(1),
      salvage: read.outputPlan.salvage,
      basePlan: read.outputPlan,
    });

    const stored = await service.getChannel({ channelId: channel.id });
    expect(levelOf(stored, 'episode')).toContainEqual(
      expect.objectContaining({ key: 'hook', removed: true, givenTo: [] }),
    );
    expect(stored.fieldDefinitions.filter((d) => d.key === 'hook')).toHaveLength(1);
  });

  it('[REQ-channel-020.S9] a plan save makes no definitions write of its own', async () => {
    const { service, channel, channelRepository } = await financeChannel();
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const spies = observe(channelRepository);
    const read = await service.getChannel({ channelId: channel.id });

    const res = await outcome(
      service.updateOutputPlan({
        channelId: channel.id,
        types: read.outputPlan.types,
        salvage: 'manual',
        basePlan: read.outputPlan,
      }),
    );

    // N6: the pruning is part of the plan write; no definitions write of its own, no full update.
    expect(spies.updateFieldDefinitions).not.toHaveBeenCalled();
    expect(spies.update).not.toHaveBeenCalled();
    expect(spies.updateOutputPlan).toHaveBeenCalledTimes(1);
    expect(spies.updateOutputPlan.mock.calls[0]?.[2]).toEqual(read.outputPlan);
    expect(res.ok).toBe(true);
  });
});

describe('REQ-channel-022 plan saves need a base and replace exactly (in memory)', () => {
  it('[REQ-channel-022.S4] a plan save without basePlan is rejected', async () => {
    const { service, channel, advanceTime } = await financeChannel();
    advanceTime(5_000);
    await expect(
      service.updateOutputPlan({
        channelId: channel.id,
        types: channel.outputPlan.types.slice(1),
        salvage: 'manual',
      } as UpdateOutputPlanInput),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof InvalidChannelInputError && e.message === 'basePlan is required',
    );
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(stored.outputPlan.salvage).toBe('ai');
    expect(stored.updatedAt).toBe(channel.updatedAt);
  });

  it('[REQ-channel-022.S5] a plan save replaces the plan exactly', async () => {
    const { service, channel } = await financeChannel();
    const p0 = channel.outputPlan;
    const sent = p0.types
      .filter((t) => t.kind !== 'shorts')
      .map((t) => (t.kind === 'script' ? { ...t, approver: 'agent' as const } : t));

    await service.updateOutputPlan({
      channelId: channel.id,
      types: sent,
      salvage: p0.salvage,
      basePlan: p0,
    });

    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.outputPlan.types.map((t) => t.id)).toEqual(sent.map((t) => t.id));
    expect(stored.outputPlan.types.some((t) => t.kind === 'shorts')).toBe(false);
    expect(stored.outputPlan.types.find((t) => t.kind === 'script')?.approver).toBe('agent');
    for (const t of stored.outputPlan.types.filter((t) => t.kind !== 'script')) {
      expect(t).toEqual(p0.types.find((o) => o.id === t.id));
    }
  });

  it('[REQ-channel-022.S6] settings key order does not make a plan conflict', async () => {
    const { service, channel } = await financeChannel();
    const withSettings = channel.outputPlan.types.map((t) =>
      t.kind === 'script'
        ? { ...t, settings: { words: 900, tone: { pace: 'slow', mood: 'dry' } } }
        : t,
    );
    await savePlan(service, { channelId: channel.id, types: withSettings, salvage: 'ai' });
    const p1 = (await service.getChannel({ channelId: channel.id })).outputPlan;

    const reorder = (plan: OutputPlan, words: number): OutputPlan => ({
      salvage: plan.salvage,
      types: plan.types.map((t) =>
        t.kind === 'script'
          ? { ...t, settings: { tone: { mood: 'dry', pace: 'slow' }, words } }
          : t,
      ),
    });

    await service.updateOutputPlan({
      channelId: channel.id,
      types: p1.types,
      salvage: 'manual',
      basePlan: reorder(p1, 900),
    });
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.outputPlan.salvage).toBe('manual');

    await expect(
      service.updateOutputPlan({
        channelId: channel.id,
        types: stored.outputPlan.types,
        salvage: 'ai',
        basePlan: reorder(stored.outputPlan, 901),
      }),
    ).rejects.toBeInstanceOf(OutputPlanChangedError);
    expect((await service.getChannel({ channelId: channel.id })).outputPlan.salvage).toBe('manual');
  });
});

describe('REQ-channel-023 definitions saves need a base (in memory)', () => {
  it('[REQ-channel-023.S6] a definitions save without baseDefinitions is rejected', async () => {
    const { service, channel } = await financeChannel();
    const d = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const hook = levelOf(d, 'episode').find((x) => x.key === 'hook')!;

    await expect(
      service.setFieldDefinitions({
        channelId: channel.id,
        level: 'episode',
        definitions: [{ ...asInput(hook), label: 'Opening Hook' }, field('Angle')],
      } as SetFieldDefinitionsInput),
    ).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof InvalidFieldDefinitionError && e.message === 'baseDefinitions is required',
    );
    const stored = await service.getChannel({ channelId: channel.id });
    expect(
      levelOf(stored, 'episode')
        .filter((x) => !x.removed)
        .map((x) => [x.key, x.label, x.removed]),
    ).toEqual([['hook', 'Hook', false]]);
    expect(stored.fieldDefinitions.some((x) => x.key === 'angle')).toBe(false);
  });

  it('[REQ-channel-023.S7] givenTo order does not make a definitions conflict', async () => {
    const { service, channel } = await financeChannel();
    const script = channel.outputPlan.types.find((t) => t.kind === 'script')!;
    const shorts = channel.outputPlan.types.find((t) => t.kind === 'shorts')!;
    const d = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook', { givenTo: [script.id, shorts.id] })],
    });
    const e0 = levelOf(d, 'episode');
    const hook = e0.find((x) => x.key === 'hook')!;
    const reordered = e0.map((x) => ({ ...x, givenTo: [...x.givenTo].reverse() }));

    await service.setFieldDefinitions({
      channelId: channel.id,
      level: 'episode',
      definitions: [{ ...asInput(hook), label: 'Opening Hook' }],
      baseDefinitions: reordered,
    });
    const stored = await service.getChannel({ channelId: channel.id });
    expect(
      levelOf(stored, 'episode')
        .filter((x) => !x.removed)
        .map((x) => x.label),
    ).toEqual(['Opening Hook']);
  });
});

describe('REQ-channel-024 one required write port (in memory)', () => {
  it('[REQ-channel-024.S1] the in-memory repository implements every required write method', () => {
    const { channelRepository } = createInMemoryChannels();
    for (const method of [
      'update',
      'updateOutputPlan',
      'setStepReview',
      'updateFieldDefinitions',
      'setFieldValues',
    ] as const) {
      expect(typeof channelRepository[method], method).toBe('function');
    }
  });

  it('[REQ-channel-024.S2] each owner write calls exactly one repository write method', async () => {
    const { service, channel, channelRepository } = await financeChannel();
    const d = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { hook: 'h' },
    });
    const spies = observe(channelRepository);
    const only = (name: keyof Spies) =>
      Object.fromEntries(Object.keys(spies).map((k) => [k, k === name ? 1 : 0]));

    await outcome(service.updateChannel({ channelId: channel.id, name: 'Renamed' }));
    expect(callCounts(spies), 'updateChannel').toEqual(only('update'));
    resetAll(spies);

    const read = await service.getChannel({ channelId: channel.id });
    await outcome(
      service.updateOutputPlan({
        channelId: channel.id,
        types: read.outputPlan.types,
        salvage: 'manual',
        basePlan: read.outputPlan,
      }),
    );
    expect(callCounts(spies), 'updateOutputPlan').toEqual(only('updateOutputPlan'));
    expect(spies.updateOutputPlan.mock.calls[0]?.[2]).toEqual(read.outputPlan);
    resetAll(spies);

    await outcome(service.setStepReview({ channelId: channel.id, step: 'script', mode: 'auto' }));
    expect(callCounts(spies), 'setStepReview').toEqual(only('setStepReview'));
    resetAll(spies);

    const e0 = levelOf(d, 'episode');
    await outcome(
      service.setFieldDefinitions({
        channelId: channel.id,
        level: 'episode',
        definitions: [{ ...asInput(e0[0]!), label: 'Opening Hook' }],
        baseDefinitions: e0,
      }),
    );
    expect(callCounts(spies), 'setFieldDefinitions').toEqual(only('updateFieldDefinitions'));
    expect(spies.updateFieldDefinitions.mock.calls[0]?.[3]).toEqual(e0);
    resetAll(spies);

    await outcome(
      service.setFieldValues({
        channelId: channel.id,
        level: 'episode',
        entityId: 'ep_1',
        values: { hook: null },
      }),
    );
    expect(callCounts(spies), 'setFieldValues').toEqual(only('setFieldValues'));
    // N1: the patch itself, with its null, not a merged map computed outside the lock.
    expect(spies.setFieldValues.mock.calls[0]?.[3]).toEqual({ hook: null });
  });
});

const READS = ['findById', 'listAll', 'getFieldValues'] as const;
const WRITES = [
  'update',
  'updateOutputPlan',
  'setStepReview',
  'updateFieldDefinitions',
  'setFieldValues',
] as const;

type Call = { method: string; args: unknown[] };

function recordCalls(repo: ChannelRepository): { calls: Call[]; reset: () => void } {
  const calls: Call[] = [];
  const target = repo as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const method of [...READS, ...WRITES, 'create', 'delete']) {
    const original = target[method]!.bind(repo);
    target[method] = (...args: unknown[]) => {
      calls.push({ method, args: structuredClone(args) });
      return original(...args);
    };
  }
  return { calls, reset: () => calls.splice(0, calls.length) };
}

function beforeWrite(calls: Call[]): { reads: string[]; write: Call | undefined } {
  const index = calls.findIndex((c) => (WRITES as readonly string[]).includes(c.method));
  return {
    reads: calls.slice(0, index === -1 ? calls.length : index).map((c) => c.method),
    write: index === -1 ? undefined : calls[index],
  };
}

describe('REQ-channel-025 every owner write hands the repository only its intent', () => {
  it('[REQ-channel-025.S16] every owner write hands the repository only its intent', async () => {
    const { service, channelRepository, fieldValues } = createInMemoryChannels();
    const channel = await service.createChannel({ name: 'Anon Analyst', niche: 'finance' });
    const withHook = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const e0 = withHook.fieldDefinitions.filter((d) => d.level === 'episode');
    const plan = withHook.outputPlan;
    const { calls, reset } = recordCalls(channelRepository);

    const failures: string[] = [];
    const noReadBefore = (name: string) => {
      const { reads, write } = beforeWrite(calls);
      if (!write) failures.push(`${name}: no repository write call`);
      if (reads.length > 0) failures.push(`${name}: read before its write: ${reads.join(', ')}`);
      return write;
    };

    // updateChannel → update(patch): exactly the given fields, nothing read before.
    reset();
    await service.updateChannel({ channelId: channel.id, name: 'Renamed' });
    const update = noReadBefore('updateChannel');
    expect(update?.method).toBe('update');
    expect(update?.args).toEqual([
      { id: channel.id, name: 'Renamed', updatedAt: expect.any(Date) },
    ]);

    // updateOutputPlan without salvage → the types, no salvage default from an early read.
    reset();
    await service.updateOutputPlan({ channelId: channel.id, types: plan.types, basePlan: plan });
    const planWrite = noReadBefore('updateOutputPlan');
    expect(planWrite?.method).toBe('updateOutputPlan');
    const intent = planWrite?.args[1] as { types: unknown[]; salvage?: unknown };
    expect(intent.types).toEqual(plan.types);
    expect(intent.salvage).toBeUndefined();
    expect(planWrite?.args[2]).toEqual(plan);

    // setStepReview → setStepReview(step, mode).
    reset();
    await service.setStepReview({ channelId: channel.id, step: 'script', mode: 'auto' });
    expect(noReadBefore('setStepReview')?.method).toBe('setStepReview');

    // setFieldDefinitions → the request's definitions as sent, not a list merged from a read.
    reset();
    const hook = e0.find((d) => d.key === 'hook')!;
    const relabel: FieldDefinitionInput[] = [
      {
        key: hook.key,
        label: 'Opening Hook',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
      },
    ];
    await service.setFieldDefinitions({
      channelId: channel.id,
      level: 'episode',
      definitions: relabel,
      baseDefinitions: e0,
    });
    const defsWrite = noReadBefore('setFieldDefinitions');
    expect(defsWrite?.method).toBe('updateFieldDefinitions');
    expect(defsWrite?.args[2]).toEqual(relabel);
    expect(defsWrite?.args[3]).toEqual(e0);

    // setFieldValues → the patch, validated under the lock, nothing read before.
    reset();
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { hook: 'h' },
    });
    const valuesWrite = noReadBefore('setFieldValues');
    expect(valuesWrite?.method).toBe('setFieldValues');
    expect(valuesWrite?.args[3]).toEqual({ hook: 'h' });

    // N1: no write decided from a read taken before its lock.
    expect(failures).toEqual([]);

    // The stored result: salvage from the locked row, the relabel, the value.
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.name).toBe('Renamed');
    expect(stored.outputPlan.salvage).toBe('ai');
    expect(stored.fieldDefinitions.filter((d) => d.level === 'episode' && !d.removed)).toEqual([
      expect.objectContaining({ key: 'hook', label: 'Opening Hook', removed: false }),
    ]);
    expect(fieldValues.get(`${channel.id}:episode:ep_1`)).toEqual({ hook: 'h' });
  });
});
