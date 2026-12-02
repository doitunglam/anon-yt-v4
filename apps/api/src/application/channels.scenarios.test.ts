import {
  countSentences,
  LEAN_DESCRIPTION_ERROR,
  LeanDescriptionSchema,
  type ChannelDetail,
  type OutputType,
} from '@aio/contract';
import { describe, expect, it } from 'vitest';
import { ChannelNotFoundError, validateLeanDescription } from '../domain/channel.js';
import { projectGivenCustomFields } from '../domain/custom-fields.js';
import { saveDefinitions, savePlan } from '../test/channel-saves.js';
import { createInMemoryChannels } from '../test/in-memory-channels.js';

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
      | (Record<string, unknown> & { fields?: Array<Record<string, unknown>> })
      | undefined;
    const custom = result.presets.find((p) => p.id === 'custom') as
      | (Record<string, unknown> & { fields?: Array<Record<string, unknown>> })
      | undefined;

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
      ['channel', 'target-audience', 'Target Audience'],
      ['channel', 'disclaimer-tagline', 'Disclaimer Tagline'],
      ['channel', 'house-tone', 'House Tone'],
      ['series', 'core-thesis', 'Core Thesis'],
      ['series', 'key-tickers', 'Key Tickers'],
      ['episode', 'episode-angle', 'Episode Angle'],
      ['episode', 'primary-sources', 'Primary Sources'],
      ['episode', 'key-numbers', 'Key Numbers'],
    ]);
    expect(
      finance.fieldDefinitions.every(
        (d) => d.filledBy === 'owner' && d.givenTo.length === 0 && d.removed === false,
      ),
    ).toBe(true);

    const custom = await service.createChannel({ name: 'Lab Channel', niche: 'custom' });
    expect(custom.fieldDefinitions.map((d) => [d.level, d.key, d.label])).toEqual([
      ['channel', 'target-audience', 'Target Audience'],
      ['channel', 'house-tone', 'House Tone'],
      ['series', 'series-premise', 'Series Premise'],
      ['episode', 'episode-focus', 'Episode Focus'],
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
      | { fields?: Array<{ level: string; label: string; kind: 'text' | 'lines'; filledBy: 'owner' | 'ai'; instruction: string; givenTo: string[] }> }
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
