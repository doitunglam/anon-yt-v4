import type {
  ChannelDetail,
  FieldDefinition,
  FieldDefinitionInput,
  OutputPlan,
  SetFieldDefinitionsInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import { describe, expect, it, vi } from 'vitest';
import {
  InvalidChannelInputError,
  InvalidFieldDefinitionError,
  OutputPlanChangedError,
} from '../domain/channel.js';
import type { ChannelRepository } from '../domain/ports.js';
import { saveDefinitions, savePlan } from '../test/channel-saves.js';
import { createInMemoryChannels } from '../test/in-memory-channels.js';

// Round 3 scenarios on the in-memory repository, which implements the required write port with
// the same semantics as Postgres (REQ-channel-024). The races of these REQs run on Postgres in
// infrastructure/db/channels.round3.pg.test.ts.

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

async function finance() {
  const ctx = createInMemoryChannels();
  const channel = await ctx.service.createChannel({ name: 'Anon Analyst', niche: 'finance' });
  return { ...ctx, channel };
}

/** The write methods of the port, observed (they are required: REQ-channel-024 M1). */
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

describe('REQ-channel-011 value patches (in memory)', () => {
  it('[REQ-channel-011.S5] clearing a value removes it from storage and the response is what is stored', async () => {
    const { service, channel } = await finance();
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
    const { service, channel } = await finance();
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
    const { service, channel } = await finance();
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
    const { service, channel, channelRepository } = await finance();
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
    const { service, channel, advanceTime } = await finance();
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
    const { service, channel } = await finance();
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
    const { service, channel } = await finance();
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
    const { service, channel } = await finance();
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
    const { service, channel } = await finance();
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
    const { service, channel, channelRepository } = await finance();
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
