import { randomUUID } from 'node:crypto';
import type {
  ChannelDetail,
  CreateChannelInput,
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  OutputPlan,
  SetFieldDefinitionsInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import {
  ChannelNotFoundError,
  FieldDefinitionsChangedError,
  InvalidFieldDefinitionError,
  InvalidFieldValueError,
  OutputPlanChangedError,
} from '../../domain/channel.js';
import {
  asInput,
  createChannelsPgContext,
  errorOf,
  field,
  levelOf,
  outcome,
  valueOf,
  type ChannelsPgContext,
  type Outcome,
} from '../../testing/channel-pg-helpers.js';
import { saveDefinitions, savePlan } from '../../testing/channel-saves.js';
import type { TestDatabase } from '../../testing/pg-test-db.js';

let ctx: ChannelsPgContext;
let t: TestDatabase;
let serviceA: ChannelsService;
let serviceB: ChannelsService;
let interleave: ChannelsPgContext['interleave'];
let rowCount: ChannelsPgContext['rowCount'];
let get: ChannelsPgContext['get'];
let finance: ChannelsPgContext['finance'];

beforeAll(async () => {
  ctx = await createChannelsPgContext();
  ({ t, serviceA, serviceB, interleave, rowCount, get, finance } = ctx);
}, 60_000);

afterAll(async () => {
  await ctx?.close();
});

async function holdAcross<A>(
  a: () => Promise<A>,
  bs: Array<() => Promise<unknown>>,
): Promise<{ a: Outcome<A>; b: Outcome<unknown>[] }> {
  let armed = t.gate.arm();
  const aResult = outcome(a());
  await Promise.race([armed.reached, aResult]);
  const bResults: Promise<Outcome<unknown>>[] = [];
  for (const b of bs) {
    const p = b();
    bResults.push(outcome(p));
    await t.settledOrBlocked(p);
    const next = t.gate.arm();
    armed.release();
    await Promise.race([next.reached, aResult]);
    armed = next;
  }
  t.gate.disarm();
  armed.release();
  return { a: await aResult, b: await Promise.all(bResults) };
}

const approversOf = (detail: ChannelDetail, step: string) =>
  detail.outputPlan.types.filter((x) => x.step === step).map((x) => x.approver);

const typeNamed = (d: ChannelDetail, name: string) => {
  const type = d.outputPlan.types.find((x) => x.name === name);
  if (!type) throw new Error(`no output named ${name}`);
  return type;
};

const storedValues = (channelId: string, entityId = 'ep_1') =>
  serviceB.getFieldValues({ channelId, level: 'episode', entityId }).then((r) => r.values);

async function seedEpisode(channelId: string, episodeId = 'ep_1'): Promise<void> {
  const seriesId = randomUUID();
  await t.pool.query(`INSERT INTO series (id, channel_id, title) VALUES ($1, $2, 'Series')`, [
    seriesId,
    channelId,
  ]);
  await t.pool.query(
    `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
     VALUES ($1, $2, $3, 1, 'Episode', 'Q?', 'P', 'planned')
     ON CONFLICT (id) DO UPDATE SET series_id = EXCLUDED.series_id, channel_id = EXCLUDED.channel_id`,
    [episodeId, seriesId, channelId],
  );
}

async function planWithout(channelId: string, ...names: string[]) {
  const d = await get(channelId);
  return serviceB.updateOutputPlan({
    channelId,
    types: d.outputPlan.types.filter((x) => !names.includes(x.name)),
    salvage: d.outputPlan.salvage,
    basePlan: d.outputPlan,
  });
}

describe('REQ-channel-016 concurrent owner writes (Postgres, controlled interleaving)', () => {
  it('[REQ-channel-016.S1] description save and step review toggle both survive', async () => {
    const ch = await finance();
    let between: ChannelDetail | undefined;
    const { a, b } = await interleave(
      () => serviceA.updateChannel({ channelId: ch.id, description: 'From tab A.' }),
      () => serviceB.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }),
      async () => {
        between = await serviceB.getChannel({ channelId: ch.id });
      },
    );
    expect(a.ok && b.ok).toBe(true);
    expect(between?.description).toBe(ch.description);
    expect(
      between?.outputPlan.types
        .filter((x) => x.step === 'script')
        .every((x) => x.approver === 'agent'),
    ).toBe(true);

    const stored = await serviceB.getChannel({ channelId: ch.id });
    expect(stored.description).toBe('From tab A.');
    const script = stored.outputPlan.types.filter((x) => x.step === 'script');
    expect(script.length).toBeGreaterThan(0);
    // N1: A must not revert B's approvers.
    expect(script.map((x) => x.approver)).toEqual(script.map(() => 'agent'));
  });

  it('[REQ-channel-016.S2] output plan save does not drop a field added meanwhile', async () => {
    const ch = await finance();
    const { a, b } = await interleave(
      () =>
        savePlan(serviceA, {
          channelId: ch.id,
          types: ch.outputPlan.types,
          salvage: 'manual',
        }),
      () =>
        saveDefinitions(serviceB, {
          channelId: ch.id,
          level: 'episode',
          definitions: [field('Key Stat')],
        }),
    );
    expect(a.ok && b.ok).toBe(true);
    const stored = await serviceB.getChannel({ channelId: ch.id });
    expect(stored.outputPlan.salvage).toBe('manual');
    expect(stored.fieldDefinitions).toContainEqual(
      expect.objectContaining({ key: 'key-stat', level: 'episode', removed: false }),
    );
  });

  it('[REQ-channel-016.S3] two value patches on one entity keep both keys', async () => {
    const ch = await finance();
    await seedEpisode(ch.id);
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Angle'), field('Hook')],
    });
    let between: Record<string, unknown> | undefined;
    const { a, b } = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'Margins' },
        }),
      () =>
        serviceB.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { hook: 'Ask why' },
        }),
      async () => {
        between = (
          await serviceB.getFieldValues({ channelId: ch.id, level: 'episode', entityId: 'ep_1' })
        ).values;
      },
    );
    expect(a.ok && b.ok).toBe(true);
    expect(between).toEqual({ hook: 'Ask why' });
    const stored = await serviceB.getFieldValues({
      channelId: ch.id,
      level: 'episode',
      entityId: 'ep_1',
    });
    expect(stored.values).toEqual({ angle: 'Margins', hook: 'Ask why' });
  });

  it('[REQ-channel-016.S4] definition saves on two levels both survive', async () => {
    const ch = await finance();
    const { a, b } = await interleave(
      () =>
        saveDefinitions(serviceA, {
          channelId: ch.id,
          level: 'series',
          definitions: [field('Arc')],
        }),
      () =>
        saveDefinitions(serviceB, {
          channelId: ch.id,
          level: 'episode',
          definitions: [field('Hook')],
        }),
    );
    expect(a.ok && b.ok).toBe(true);
    const stored = await serviceB.getChannel({ channelId: ch.id });
    const active = stored.fieldDefinitions
      .filter((d) => !d.removed && d.level !== 'channel')
      .map((d) => [d.level, d.key]);
    expect(active.sort()).toEqual([
      ['episode', 'hook'],
      ['series', 'arc'],
    ]);
  });

  it('[REQ-channel-016.S5] same field: last commit wins, other parts kept', async () => {
    const ch = await finance();
    const { a, b } = await interleave(
      () => serviceA.updateChannel({ channelId: ch.id, description: 'A wins.' }),
      () => serviceB.updateChannel({ channelId: ch.id, name: 'Bee', description: 'B loses.' }),
    );
    expect(b.ok).toBe(true);
    expect(a.ok).toBe(true);
    const stored = await serviceB.getChannel({ channelId: ch.id });
    expect(stored.description).toBe('A wins.');
    expect(stored.name).toBe('Bee');
    if (a.ok) {
      expect(a.value.description).toBe('A wins.');
      expect(a.value.name).toBe('Bee');
    }
  });
});

describe('REQ-channel-017 writes racing a delete (Postgres, controlled interleaving)', () => {
  async function expectGone(channelId: string) {
    expect(await rowCount('SELECT count(*) AS n FROM channels WHERE id = $1', [channelId])).toBe(0);
    expect(
      await rowCount('SELECT count(*) AS n FROM custom_field_values WHERE channel_id = $1', [
        channelId,
      ]),
    ).toBe(0);
  }

  it('[REQ-channel-017.S1] metadata update racing a delete reports Not Found', async () => {
    const ch = await finance();
    const { a, b } = await interleave(
      () => serviceA.updateChannel({ channelId: ch.id, description: 'Too late.' }),
      () => serviceB.deleteChannel({ channelId: ch.id }),
    );
    expect(b).toEqual({ ok: true, value: { ok: true } });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.error).toBeInstanceOf(ChannelNotFoundError);
    await expectGone(ch.id);
  });

  it('[REQ-channel-017.S2] value patch racing a delete reports Not Found, not a database error', async () => {
    const ch = await finance();
    await seedEpisode(ch.id);
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Angle')],
    });
    const { a, b } = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'Margins' },
        }),
      () => serviceB.deleteChannel({ channelId: ch.id }),
    );
    expect(b.ok).toBe(true);
    expect(a.ok).toBe(false);
    if (!a.ok) {
      expect(a.error).toBeInstanceOf(ChannelNotFoundError);
      expect(String((a.error as Error).message)).not.toMatch(/foreign key/i);
    }
    await expectGone(ch.id);
  });

  it('[REQ-channel-017.S3] plan, review and definition writes racing a delete report Not Found', async () => {
    const writes: Array<[string, (ch: ChannelDetail) => Promise<unknown>]> = [
      [
        'updateOutputPlan',
        (ch) =>
          savePlan(serviceA, {
            channelId: ch.id,
            types: ch.outputPlan.types,
            salvage: 'manual',
          }),
      ],
      [
        'setStepReview',
        (ch) => serviceA.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }),
      ],
      [
        'setFieldDefinitions',
        (ch) =>
          saveDefinitions(serviceA, {
            channelId: ch.id,
            level: 'episode',
            definitions: [field('Hook')],
          }),
      ],
    ];
    for (const [name, write] of writes) {
      const ch = await finance(name);
      const { a, b } = await interleave(
        () => write(ch),
        () => serviceB.deleteChannel({ channelId: ch.id }),
      );
      expect(b.ok, name).toBe(true);
      expect(a.ok, name).toBe(false);
      if (!a.ok) expect(a.error, name).toBeInstanceOf(ChannelNotFoundError);
      await expectGone(ch.id);
    }
  });
});

describe('REQ-channel-021 concurrent create is idempotent per request (Postgres)', () => {
  function createInput(name: string, niche: 'finance' | 'custom', requestId?: string) {
    return { name, niche, ...(requestId ? { requestId } : {}) } as CreateChannelInput;
  }

  const countByName = (name: string) =>
    rowCount('SELECT count(*) AS n FROM channels WHERE name = $1', [name]);

  it('[REQ-channel-021.S2] two concurrent creates of the same request make one channel', async () => {
    const input = createInput('Macro Watch S2', 'finance', 'req-2');
    const { a, b } = await interleave(
      () => serviceA.createChannel(input),
      () => serviceB.createChannel(input),
    );
    if (!a.ok) throw a.error;
    if (!b.ok) throw b.error;
    expect(a.value.id).toBe(b.value.id);
    expect(await countByName('Macro Watch S2')).toBe(1);
  });
});

describe('REQ-channel-016 serialized writes never exhaust (Postgres)', () => {
  it('[REQ-channel-016.S6] a write that keeps meeting newer commits still succeeds', async () => {
    const ch = await finance();
    const { a, b } = await holdAcross(
      () => serviceA.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }),
      [
        () => serviceB.updateChannel({ channelId: ch.id, name: 'S6 Name' }),
        () => serviceB.updateChannel({ channelId: ch.id, description: 'S6 description.' }),
        () => serviceB.updateChannel({ channelId: ch.id, language: 'German' }),
        () => serviceB.setStepReview({ channelId: ch.id, step: 'topic', mode: 'auto' }),
        () => serviceB.setStepReview({ channelId: ch.id, step: 'material', mode: 'auto' }),
        () => serviceB.setStepReview({ channelId: ch.id, step: 'assembly', mode: 'auto' }),
      ],
    );
    // N4: no write fails because others committed while it ran.
    if (!a.ok) throw a.error;
    for (const r of b) if (!r.ok) throw r.error;

    const stored = await serviceB.getChannel({ channelId: ch.id });
    for (const step of ['script', 'topic', 'material', 'assembly']) {
      const approvers = approversOf(stored, step);
      expect(approvers.length).toBeGreaterThan(0);
      expect(approvers).toEqual(approvers.map(() => 'agent'));
    }
    expect(stored.name).toBe('S6 Name');
    expect(stored.description).toBe('S6 description.');
    expect(stored.language).toBe('German');
  });

  it('[REQ-channel-016.S7] twenty concurrent writes to different parts all survive', async () => {
    const ch = await finance('Busy S7');
    await seedEpisode(ch.id);
    const keys = Array.from({ length: 10 }, (_, i) => `k${i + 1}`);
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: keys.map((k) => field(k.toUpperCase())),
    });
    const steps = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;
    const writes: Array<Promise<unknown>> = [
      ...steps.map((step) => serviceA.setStepReview({ channelId: ch.id, step, mode: 'auto' })),
      serviceA.updateChannel({ channelId: ch.id, name: 'Busy S7 renamed' }),
      serviceB.updateChannel({ channelId: ch.id, description: 'Busy all day.' }),
      serviceA.updateChannel({ channelId: ch.id, language: 'French' }),
      saveDefinitions(serviceB, {
        channelId: ch.id,
        level: 'series',
        definitions: [field('Arc')],
      }),
      saveDefinitions(serviceA, {
        channelId: ch.id,
        level: 'channel',
        definitions: [field('Tagline')],
      }),
      ...keys.map((k, i) =>
        (i % 2 ? serviceA : serviceB).setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { [k]: `v${i + 1}` },
        }),
      ),
    ];
    expect(writes).toHaveLength(20);
    const results = await Promise.allSettled(writes);
    const failed = results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => `${(r.reason as Error)?.name}: ${(r.reason as Error)?.message}`);
    // N4: none fails with ChannelChangedError / CONFLICT.
    expect(failed).toEqual([]);

    const stored = await serviceB.getChannel({ channelId: ch.id });
    expect(stored.outputPlan.types.every((x) => x.approver === 'agent')).toBe(true);
    expect(stored.name).toBe('Busy S7 renamed');
    expect(stored.description).toBe('Busy all day.');
    expect(stored.language).toBe('French');
    const active = stored.fieldDefinitions
      .filter((d) => !d.removed)
      .map((d) => `${d.level}:${d.key}`);
    expect(active).toEqual(expect.arrayContaining(['series:arc', 'channel:tagline']));
    expect(active.filter((x) => x.startsWith('episode:'))).toHaveLength(10);
    const values = await serviceB.getFieldValues({
      channelId: ch.id,
      level: 'episode',
      entityId: 'ep_1',
    });
    expect(values.values).toEqual(Object.fromEntries(keys.map((k, i) => [k, `v${i + 1}`])));
  });
});

describe('REQ-channel-022 concurrent output-plan save vs step-review (Postgres)', () => {
  function planSave(channelId: string, base: OutputPlan, salvage: 'ai' | 'manual') {
    return { channelId, types: base.types, salvage, basePlan: base } as UpdateOutputPlanInput;
  }

  it('[REQ-channel-022.S2] a step-review toggle that commits while a plan save is in flight wins', async () => {
    const ch = await finance();
    const { a, b } = await interleave(
      () => savePlan(serviceA, planSave(ch.id, ch.outputPlan, 'manual')),
      () => serviceB.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }),
    );
    if (!b.ok) throw b.error;
    expect(a.ok).toBe(false);
    if (!a.ok) {
      expect(a.error).toMatchObject({
        name: 'OutputPlanChangedError',
        message: 'Output plan changed elsewhere',
      });
    }
    const stored = await serviceB.getChannel({ channelId: ch.id });
    const script = approversOf(stored, 'script');
    expect(script.length).toBeGreaterThan(0);
    expect(script).toEqual(script.map(() => 'agent'));
    expect(stored.outputPlan.salvage).toBe('ai');
  });
});

describe('REQ-channel-023 concurrent field-definitions save (Postgres)', () => {
  function defsSave(
    channelId: string,
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
    base: FieldDefinition[],
  ) {
    return { channelId, level, definitions, baseDefinitions: base } as SetFieldDefinitionsInput;
  }

  it('[REQ-channel-023.S2] a remove that commits while a relabel is in flight wins', async () => {
    const ch = await finance();
    const read = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook'), field('Angle')],
    });
    const e0 = levelOf(read, 'episode');
    const hook = e0.find((d) => d.key === 'hook')!;
    const angle = e0.find((d) => d.key === 'angle')!;
    const { a, b } = await interleave(
      () =>
        saveDefinitions(
          serviceA,
          defsSave(
            ch.id,
            'episode',
            [asInput(hook, { label: 'Opening Hook' }), asInput(angle)],
            e0,
          ),
        ),
      () => saveDefinitions(serviceB, defsSave(ch.id, 'episode', [asInput(hook)], e0)),
    );
    if (!b.ok) throw b.error;
    expect(a.ok).toBe(false);
    if (!a.ok) {
      expect(a.error).toMatchObject({
        name: 'FieldDefinitionsChangedError',
        message: 'Field definitions changed elsewhere',
      });
    }
    const stored = await serviceB.getChannel({ channelId: ch.id });
    expect(
      levelOf(stored, 'episode')
        .filter((d) => ['hook', 'angle'].includes(d.key))
        .map((d) => [d.key, d.label, d.removed]),
    ).toEqual([
      ['hook', 'Hook', false],
      ['angle', 'Angle', true],
    ]);
  });
});

describe('REQ-channel-016 value patches racing on one entity (Postgres, controlled interleaving)', () => {
  async function episodeWithBoth() {
    const ch = await finance();
    await seedEpisode(ch.id);
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Angle'), field('Hook')],
    });
    await serviceB.setFieldValues({
      channelId: ch.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { angle: 'a0', hook: 'h0' },
    });
    return ch;
  }
  const valuesOf = async (channelId: string) =>
    (await serviceB.getFieldValues({ channelId, level: 'episode', entityId: 'ep_1' })).values;

  it('[REQ-channel-016.S8] two value patches on an entity that already holds both keys keep both', async () => {
    const ch = await episodeWithBoth();
    const { a, b } = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'A' },
        }),
      () =>
        serviceB.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { hook: 'B' },
        }),
    );
    expect(a.ok && b.ok).toBe(true);
    // N1 / N2: B's hook is not reverted to h0.
    expect(await valuesOf(ch.id)).toEqual({ angle: 'A', hook: 'B' });
    // A's response is the stored map after its write.
    expect(a.ok ? a.value.values : null).toEqual({ angle: 'A', hook: 'B' });
  });

  it('[REQ-channel-016.S9] a clear and a set racing on one entity both apply', async () => {
    const ch = await episodeWithBoth();
    const { a, b } = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: null },
        }),
      () =>
        serviceB.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { hook: 'B' },
        }),
    );
    expect(a.ok && b.ok).toBe(true);
    expect(await valuesOf(ch.id)).toEqual({ hook: 'B' });
  });
});

describe('REQ-channel-020 concurrent plan saves and field definitions (Postgres)', () => {
  it('[REQ-channel-020.S5] a plan save in flight does not revert a relabel', async () => {
    const ch = await finance();
    const d = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'channel',
      definitions: [field('Tagline')],
    });
    const d0 = levelOf(d, 'channel');
    const tagline = d0.find((x) => x.key === 'tagline')!;
    const p0 = d.outputPlan;
    const { a, b } = await interleave(
      () =>
        serviceA.updateOutputPlan({
          channelId: ch.id,
          types: p0.types,
          salvage: 'manual',
          basePlan: p0,
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'channel',
          definitions: [{ ...asInput(tagline), label: 'Motto' }],
          baseDefinitions: d0,
        }),
    );
    expect(b.ok).toBe(true);
    expect(a.ok).toBe(true);
    const stored = await get(ch.id);
    expect(stored.outputPlan.salvage).toBe('manual');
    expect(
      levelOf(stored, 'channel')
        .filter((x) => !x.removed)
        .map((x) => [x.key, x.label, x.removed]),
    ).toEqual([['tagline', 'Motto', false]]);
  });

  it('[REQ-channel-020.S6] a plan save in flight does not bring back a field removed meanwhile', async () => {
    const ch = await finance();
    const d = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook'), field('Angle')],
    });
    const e0 = levelOf(d, 'episode');
    const p0 = d.outputPlan;
    const { a, b } = await interleave(
      () =>
        serviceA.updateOutputPlan({
          channelId: ch.id,
          types: p0.types,
          salvage: 'manual',
          basePlan: p0,
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [asInput(e0.find((x) => x.key === 'hook')!)],
          baseDefinitions: e0,
        }),
    );
    expect(b.ok).toBe(true);
    expect(a.ok).toBe(true);
    const stored = await get(ch.id);
    expect(
      levelOf(stored, 'episode')
        .filter((x) => ['angle', 'hook'].includes(x.key))
        .map((x) => [x.key, x.removed])
        .sort(),
    ).toEqual([
      ['angle', true],
      ['hook', false],
    ]);
  });

  it('[REQ-channel-020.S8] pruning applies to a field added while the plan save was in flight', async () => {
    const ch = await finance();
    const p0 = ch.outputPlan;
    const e0 = levelOf(ch, 'episode');
    const shorts = p0.types.find((x) => x.kind === 'shorts')!;
    const { a, b } = await interleave(
      () =>
        serviceA.updateOutputPlan({
          channelId: ch.id,
          types: p0.types.filter((x) => x.id !== shorts.id),
          salvage: p0.salvage,
          basePlan: p0,
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [field('Clip Hook', { givenTo: [shorts.id] })],
          baseDefinitions: e0,
        }),
    );
    expect(b.ok).toBe(true);
    expect(a.ok).toBe(true);
    const stored = await get(ch.id);
    expect(stored.outputPlan.types.some((x) => x.id === shorts.id)).toBe(false);
    expect(levelOf(stored, 'episode')).toContainEqual(
      expect.objectContaining({ key: 'clip-hook', removed: true, givenTo: [] }),
    );
  });
});

describe('REQ-channel-025 metadata update decides under the lock (Postgres)', () => {
  it('[REQ-channel-025.S1] a rename equal to the early read still wins when it commits last', async () => {
    const ch = await finance('Anon Analyst');

    const r = await interleave(
      () => serviceA.updateChannel({ channelId: ch.id, name: 'Anon Analyst' }),
      () => serviceB.updateChannel({ channelId: ch.id, name: 'Other Tab Name' }),
    );

    expect(valueOf(r.b).name).toBe('Other Tab Name');
    // M2 / N2: A committed last, so its value decides the field, and its response shows it.
    expect(valueOf(r.a).name).toBe('Anon Analyst');
    expect((await get(ch.id)).name).toBe('Anon Analyst');
  });
});

describe('REQ-channel-025 definitions saves decide under the lock (Postgres)', () => {
  it('[REQ-channel-025.S2] a definitions save that names an output removed meanwhile is rejected', async () => {
    const ch = await finance();
    const shorts = typeNamed(ch, 'Shorts');

    const r = await interleave(
      () =>
        serviceA.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [field('Clip Hook', { givenTo: [shorts.id] })],
          baseDefinitions: levelOf(ch, 'episode'),
        }),
      () => planWithout(ch.id, 'Shorts'),
    );

    expect(r.b.ok).toBe(true);
    const error = errorOf(r.a);
    expect(error).toBeInstanceOf(InvalidFieldDefinitionError);
    expect((error as Error).message).toBe(`No output ${shorts.id}`);

    const stored = await get(ch.id);
    expect(stored.outputPlan.types.some((x) => x.id === shorts.id)).toBe(false);
    // N5: nothing written; N3: no active definition names an output outside the plan.
    expect(levelOf(stored, 'episode')).toEqual(levelOf(ch, 'episode'));
    const planIds = new Set(stored.outputPlan.types.map((x) => x.id));
    expect(
      stored.fieldDefinitions.filter((x) => !x.removed && x.givenTo.some((g) => !planIds.has(g))),
    ).toEqual([]);
  });

  it('[REQ-channel-025.S3] a definitions save on a level that a plan save pruned meanwhile is a conflict', async () => {
    const ch = await finance();
    const shorts = typeNamed(ch, 'Shorts');
    const script = typeNamed(ch, 'Script');
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook', { givenTo: [shorts.id] })],
    });
    const d = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'series',
      definitions: [field('Arc', { givenTo: [script.id] })],
    });
    const e0 = levelOf(d, 'episode');
    const s0 = levelOf(d, 'series');
    const hook = e0.find((x) => x.key === 'hook')!;
    const arc = s0.find((x) => x.key === 'arc')!;

    const first = await interleave(
      () =>
        serviceA.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [asInput(hook, { label: 'Opening Hook' })],
          baseDefinitions: e0,
        }),
      () => planWithout(ch.id, 'Shorts'),
    );
    expect(first.b.ok).toBe(true);
    expect(errorOf(first.a)).toBeInstanceOf(FieldDefinitionsChangedError);
    expect(levelOf(await get(ch.id), 'episode')).toContainEqual(
      expect.objectContaining({ key: 'hook', label: 'Hook', removed: true, givenTo: [] }),
    );

    const second = await interleave(
      () =>
        serviceA.setFieldDefinitions({
          channelId: ch.id,
          level: 'series',
          definitions: [asInput(arc, { label: 'Season Arc' })],
          baseDefinitions: s0,
        }),
      () => planWithout(ch.id, 'Thumbnail B'),
    );
    expect(second.b.ok).toBe(true);
    expect(second.a.ok).toBe(true);
    const stored = await get(ch.id);
    expect(levelOf(stored, 'series')).toContainEqual(
      expect.objectContaining({
        key: 'arc',
        label: 'Season Arc',
        givenTo: [script.id],
        removed: false,
      }),
    );
    expect(stored.outputPlan.types.some((x) => x.name === 'Thumbnail B')).toBe(false);
  });

  it('[REQ-channel-025.S4] new keys are unique across levels saved at the same time', async () => {
    const ch = await finance();

    const r = await interleave(
      () =>
        serviceA.setFieldDefinitions({
          channelId: ch.id,
          level: 'series',
          definitions: [field('Hook')],
          baseDefinitions: levelOf(ch, 'series'),
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [field('Hook')],
          baseDefinitions: levelOf(ch, 'episode'),
        }),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a.ok).toBe(true);
    const stored = await get(ch.id);
    expect(
      levelOf(stored, 'episode')
        .filter((x) => !x.removed)
        .map((x) => x.key),
    ).toEqual(['hook']);
    expect(
      levelOf(stored, 'series')
        .filter((x) => !x.removed)
        .map((x) => x.key),
    ).toEqual(['hook-2']);
    const keys = stored.fieldDefinitions.map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('REQ-channel-025 values saves decide under the lock (Postgres)', () => {
  async function episodeFields(...defs: FieldDefinitionInput[]) {
    const ch = await finance();
    const d = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: defs,
    });
    await seedEpisode(ch.id);
    return { ch, e0: levelOf(d, 'episode') };
  }

  it('[REQ-channel-025.S5] a value for a field removed meanwhile is rejected', async () => {
    const { ch, e0 } = await episodeFields(field('Hook'), field('Angle'));

    const r = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'late' },
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [asInput(e0.find((x) => x.key === 'hook')!)],
          baseDefinitions: e0,
        }),
    );

    expect(r.b.ok).toBe(true);
    const error = errorOf(r.a);
    expect(error).toBeInstanceOf(InvalidFieldValueError);
    expect((error as Error).message).toBe('No field angle');
    expect(await storedValues(ch.id)).not.toHaveProperty('angle');
  });

  it('[REQ-channel-025.S6] a value of the kind a field had before a change is rejected', async () => {
    const { ch, e0 } = await episodeFields(field('Hook'));

    const r = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { hook: 'One line' },
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: [asInput(e0[0]!, { kind: 'lines' })],
          baseDefinitions: e0,
        }),
    );

    expect(r.b.ok).toBe(true);
    const error = errorOf(r.a);
    expect(error).toBeInstanceOf(InvalidFieldValueError);
    expect((error as Error).message).toBe('Hook takes lines');
    expect(await storedValues(ch.id)).not.toHaveProperty('hook');
  });

  it('[REQ-channel-025.S7] a value for a field restored meanwhile is accepted', async () => {
    const { ch, e0: both } = await episodeFields(field('Hook'), field('Angle'));
    const removed = await serviceB.setFieldDefinitions({
      channelId: ch.id,
      level: 'episode',
      definitions: [asInput(both.find((x) => x.key === 'hook')!)],
      baseDefinitions: both,
    });
    const e0 = levelOf(removed, 'episode');
    expect(e0.find((x) => x.key === 'angle')?.removed).toBe(true);

    const r = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'Margins' },
        }),
      () =>
        serviceB.setFieldDefinitions({
          channelId: ch.id,
          level: 'episode',
          definitions: e0.map((x) => asInput(x)),
          baseDefinitions: e0,
        }),
    );

    expect(r.b.ok).toBe(true);
    // N4: valid against the locked definitions, so it is applied, not rejected from an early read.
    expect(valueOf(r.a).values).toEqual({ angle: 'Margins' });
    expect(await storedValues(ch.id)).toEqual({ angle: 'Margins' });
  });

  it('[REQ-channel-025.S8] a value for a field that a plan save soft-removed meanwhile is rejected', async () => {
    const ch = await finance();
    await seedEpisode(ch.id);
    const shorts = typeNamed(ch, 'Shorts');
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Angle', { givenTo: [shorts.id] })],
    });

    const r = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'late' },
        }),
      () => planWithout(ch.id, 'Shorts'),
    );

    expect(r.b.ok).toBe(true);
    expect(levelOf(await get(ch.id), 'episode')).toContainEqual(
      expect.objectContaining({ key: 'angle', removed: true }),
    );
    const error = errorOf(r.a);
    expect(error).toBeInstanceOf(InvalidFieldValueError);
    expect((error as Error).message).toBe('No field angle');
    expect(await storedValues(ch.id)).not.toHaveProperty('angle');
  });

  it('[REQ-channel-025.S12] two value patches of one key: the last commit decides', async () => {
    const { ch } = await episodeFields(field('Angle'));
    await serviceB.setFieldValues({
      channelId: ch.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { angle: 'a0' },
    });

    const r = await interleave(
      () =>
        serviceA.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'A' },
        }),
      () =>
        serviceB.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'B' },
        }),
    );

    expect(r.b.ok).toBe(true);
    expect(valueOf(r.a).values).toEqual({ angle: 'A' });
    expect(await storedValues(ch.id)).toEqual({ angle: 'A' });
  });
});

describe('REQ-channel-025 plan and step-review pairs (Postgres)', () => {
  it('[REQ-channel-025.S9] two plan saves on the same base: the later one is a conflict', async () => {
    const ch = await finance();
    const p0 = ch.outputPlan;

    const r = await interleave(
      () =>
        serviceA.updateOutputPlan({
          channelId: ch.id,
          types: p0.types.slice(1),
          salvage: p0.salvage,
          basePlan: p0,
        }),
      () =>
        serviceB.updateOutputPlan({
          channelId: ch.id,
          types: p0.types,
          salvage: 'manual',
          basePlan: p0,
        }),
    );

    expect(r.b.ok).toBe(true);
    expect(errorOf(r.a)).toBeInstanceOf(OutputPlanChangedError);
    const stored = await get(ch.id);
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(stored.outputPlan.salvage).toBe('manual');
  });

  it('[REQ-channel-025.S10] a step review applies to the plan a plan save committed meanwhile', async () => {
    const ch = await finance();
    const p0 = ch.outputPlan;

    const r = await interleave(
      () => serviceA.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }),
      () =>
        serviceB.updateOutputPlan({
          channelId: ch.id,
          types: [
            ...p0.types,
            {
              name: 'Glossary',
              kind: 'document',
              step: 'script',
              brief: '',
              checklist: [],
              partChecklist: [],
              approver: 'owner',
              settings: {},
            },
          ],
          salvage: 'manual',
          basePlan: p0,
        }),
    );

    expect(r.b.ok).toBe(true);
    expect(r.a.ok).toBe(true);
    const stored = await get(ch.id);
    const scriptTypes = stored.outputPlan.types.filter((x) => x.step === 'script');
    expect(scriptTypes.map((x) => x.name)).toContain('Glossary');
    expect(scriptTypes.every((x) => x.approver === 'agent')).toBe(true);
    expect(stored.outputPlan.salvage).toBe('manual');
  });

  it('[REQ-channel-025.S11] two step reviews of one step: the last commit decides', async () => {
    const ch = await finance();

    const r = await interleave(
      () => serviceA.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }),
      () => serviceB.setStepReview({ channelId: ch.id, step: 'script', mode: 'owner' }),
    );

    expect(r.b.ok).toBe(true);
    expect(valueOf(r.a).reviewMap.steps.find((s) => s.step === 'script')?.mode).toBe('auto');
    const stored = await get(ch.id);
    expect(
      stored.outputPlan.types
        .filter((x) => x.step === 'script')
        .every((x) => x.approver === 'agent'),
    ).toBe(true);
  });
});

describe('REQ-channel-025 deletes and creates in the matrix (Postgres)', () => {
  const countRows = async (sql: string, params: unknown[]) =>
    ((await t.pool.query(sql, params)).rows[0] as { n: number }).n;

  it('[REQ-channel-025.S13] a delete held while a value save commits removes it with the channel', async () => {
    const ch = await finance();
    await seedEpisode(ch.id);
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Angle')],
    });

    const r = await interleave(
      () => serviceA.deleteChannel({ channelId: ch.id }),
      () =>
        serviceB.setFieldValues({
          channelId: ch.id,
          level: 'episode',
          entityId: 'ep_1',
          values: { angle: 'x' },
        }),
    );

    expect(r.b.ok).toBe(true);
    expect(valueOf(r.a)).toEqual({ ok: true });
    expect(await countRows('SELECT count(*)::int AS n FROM channels WHERE id = $1', [ch.id])).toBe(
      0,
    );
    expect(
      await countRows('SELECT count(*)::int AS n FROM custom_field_values WHERE channel_id = $1', [
        ch.id,
      ]),
    ).toBe(0);
  });

  it('[REQ-channel-025.S14] the second of two deletes is Not Found', async () => {
    const ch = await finance();

    const r = await interleave(
      () => serviceA.deleteChannel({ channelId: ch.id }),
      () => serviceB.deleteChannel({ channelId: ch.id }),
    );

    expect(valueOf(r.b)).toEqual({ ok: true });
    expect(errorOf(r.a)).toBeInstanceOf(ChannelNotFoundError);
    await expect(get(ch.id)).rejects.toBeInstanceOf(ChannelNotFoundError);
  });

  it('[REQ-channel-025.S15] a repeated create held while its channel is deleted creates a new one', async () => {
    const requestId = `req-25-${randomUUID()}`;
    const first = await serviceB.createChannel({
      name: 'Macro Watch',
      niche: 'finance',
      requestId,
    });

    const r = await interleave(
      () => serviceA.createChannel({ name: 'Macro Watch', niche: 'finance', requestId }),
      () => serviceB.deleteChannel({ channelId: first.id }),
    );

    expect(r.b.ok).toBe(true);
    const created = valueOf(r.a);
    expect(created.id).not.toBe(first.id);
    expect(created.name).toBe('Macro Watch');
    expect(
      await countRows('SELECT count(*)::int AS n FROM channels WHERE create_request_id = $1', [
        requestId,
      ]),
    ).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
