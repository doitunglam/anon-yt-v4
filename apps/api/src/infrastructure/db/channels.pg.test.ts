import { randomUUID } from 'node:crypto';
import type {
  ChannelDetail,
  CreateChannelInput,
  FieldDefinitionInput,
  FieldDefinition,
  FieldLevel,
  OutputPlan,
  SetFieldDefinitionsInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import { call } from '@orpc/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { ChannelNotFoundError } from '../../domain/channel.js';
import { saveDefinitions, savePlan } from '../../test/channel-saves.js';
import { createTestDatabase, type TestDatabase } from '../../test/pg-test-db.js';
import { ChannelsController } from '../../interface/channels.controller.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';

// Postgres-backed scenarios (docs/spec-standard.md §3): every race here is a controlled
// interleaving. Write A runs on the gated pool and is held right before its first
// INSERT/UPDATE/DELETE; write B runs on the plain pool until it settles or waits on a lock.

let t: TestDatabase;
let serviceA: ChannelsService;
let serviceB: ChannelsService;

beforeAll(async () => {
  t = await createTestDatabase();
  const deps = {
    idGenerator: { nextId: () => randomUUID() },
    clock: { now: () => new Date() },
  };
  serviceA = new ChannelsService({
    ...deps,
    channelRepository: new DrizzleChannelRepository(t.gatedDb),
  });
  serviceB = new ChannelsService({
    ...deps,
    channelRepository: new DrizzleChannelRepository(t.db),
  });
}, 60_000);

afterAll(async () => {
  await t?.close();
});

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

function outcome<T>(promise: Promise<T>): Promise<Outcome<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

/** A reads, B commits (or blocks on A's lock), `between` runs, then A goes on. */
async function interleave<A, B>(
  a: () => Promise<A>,
  b: () => Promise<B>,
  between?: () => Promise<void>,
): Promise<{ a: Outcome<A>; b: Outcome<B> }> {
  const { reached, release } = t.gate.arm();
  const aResult = outcome(a());
  await Promise.race([reached, aResult]);
  const bPromise = b();
  const bResult = outcome(bPromise);
  await t.settledOrBlocked(bPromise);
  if (between) await between();
  release();
  const resultA = await aResult;
  t.gate.disarm();
  return { a: resultA, b: await bResult };
}

async function rowCount(sql: string, params: unknown[]): Promise<number> {
  const res = await t.pool.query(sql, params);
  return Number((res.rows[0] as { n: string | number }).n);
}

function field(label: string, extra: Partial<FieldDefinitionInput> = {}): FieldDefinitionInput {
  return { label, kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], ...extra };
}

async function finance(name = 'Anon Analyst'): Promise<ChannelDetail> {
  return serviceB.createChannel({ name, niche: 'finance' });
}

describe('REQ-channel-003 delete cascades in Postgres', () => {
  it('[REQ-channel-003.S2] cascade removes values at every level and nothing else', async () => {
    const ch1 = await finance('One');
    const ch2 = await finance('Two');
    for (const ch of [ch1, ch2]) {
      await saveDefinitions(serviceB, {
        channelId: ch.id,
        level: 'channel',
        definitions: [field('Tagline')],
      });
    }
    await saveDefinitions(serviceB, {
      channelId: ch1.id,
      level: 'series',
      definitions: [field('Arc')],
    });
    await saveDefinitions(serviceB, {
      channelId: ch1.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    await serviceB.setFieldValues({
      channelId: ch1.id,
      level: 'channel',
      entityId: ch1.id,
      values: { tagline: 'a' },
    });
    await serviceB.setFieldValues({
      channelId: ch1.id,
      level: 'series',
      entityId: 'se_1',
      values: { arc: 'b' },
    });
    await serviceB.setFieldValues({
      channelId: ch1.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { hook: 'c' },
    });
    await serviceB.setFieldValues({
      channelId: ch2.id,
      level: 'channel',
      entityId: ch2.id,
      values: { tagline: 'keep' },
    });
    const ch2Before = await serviceB.getChannel({ channelId: ch2.id });
    expect(
      await rowCount('SELECT count(*) AS n FROM custom_field_values WHERE channel_id = $1', [
        ch1.id,
      ]),
    ).toBe(3);

    await serviceB.deleteChannel({ channelId: ch1.id });

    expect(
      await rowCount('SELECT count(*) AS n FROM custom_field_values WHERE channel_id = $1', [
        ch1.id,
      ]),
    ).toBe(0);
    expect(await rowCount('SELECT count(*) AS n FROM channels WHERE id = $1', [ch1.id])).toBe(0);
    expect(await serviceB.getChannel({ channelId: ch2.id })).toEqual(ch2Before);
    const ch2Values = await t.pool.query(
      'SELECT entity_level, entity_id, "values" FROM custom_field_values WHERE channel_id = $1',
      [ch2.id],
    );
    expect(ch2Values.rows).toEqual([
      { entity_level: 'channel', entity_id: ch2.id, values: { tagline: 'keep' } },
    ]);
  });
});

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

describe('REQ-channel-021 create is idempotent per request (Postgres)', () => {
  /** `requestId` is added to CreateChannelInput by green; the cast keeps red compiling. */
  function createInput(name: string, niche: 'finance' | 'custom', requestId?: string) {
    return { name, niche, ...(requestId ? { requestId } : {}) } as CreateChannelInput;
  }

  const countByName = (name: string) =>
    rowCount('SELECT count(*) AS n FROM channels WHERE name = $1', [name]);

  it('[REQ-channel-021.S1] a repeated create returns the first channel', async () => {
    const first = await serviceB.createChannel(createInput('Macro Watch S1', 'finance', 'req-1'));
    const again = await serviceB.createChannel(createInput('Macro Watch S1', 'finance', 'req-1'));
    expect(again.id).toBe(first.id);
    expect(await countByName('Macro Watch S1')).toBe(1);
    const row = await t.pool.query('SELECT create_request_id FROM channels WHERE id = $1', [
      first.id,
    ]);
    expect(row.rows[0]).toEqual({ create_request_id: 'req-1' });
  });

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

  it('[REQ-channel-021.S3] the same requestId with a different payload is a conflict', async () => {
    await serviceB.createChannel(createInput('Macro Watch S3', 'finance', 'req-3'));
    const controller = new ChannelsController(serviceB);
    await expect(
      call(controller.create(), createInput('Other S3', 'custom', 'req-3')),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Request req-3 already created a different channel',
    });
    expect(await countByName('Other S3')).toBe(0);
    expect(await countByName('Macro Watch S3')).toBe(1);
  });

  it('[REQ-channel-021.S4] different or missing requestIds are separate creates', async () => {
    await serviceB.createChannel(createInput('Twin S4', 'finance', 'req-a'));
    await serviceB.createChannel(createInput('Twin S4', 'finance', 'req-b'));
    await serviceB.createChannel(createInput('Twin S4', 'finance'));
    await serviceB.createChannel(createInput('Twin S4', 'finance'));
    expect(await countByName('Twin S4')).toBe(4);
  });

  it('[REQ-channel-021.S6] a repeat after the channel was deleted creates a new channel', async () => {
    const first = await serviceB.createChannel(createInput('Macro Watch S6', 'finance', 'req-6'));
    await serviceB.deleteChannel({ channelId: first.id });
    const again = await serviceB.createChannel(createInput('Macro Watch S6', 'finance', 'req-6'));
    expect(again.id).not.toBe(first.id);
    expect(await countByName('Macro Watch S6')).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Round 2 (channel verify findings): serialized writes, original create payload, plan CAS.
// ---------------------------------------------------------------------------------------------

/**
 * A is held before each of its write or locking statements; before every release one B runs
 * until it settles or waits on a lock. With compare-and-set retries A meets a newer commit on
 * every attempt; with a row lock B waits for A instead (REQ-channel-016.S6).
 */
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

describe('REQ-channel-021 a repeat is compared with the original create payload (Postgres)', () => {
  function createInput(name: string, requestId: string) {
    return { name, niche: 'finance', requestId } as CreateChannelInput;
  }
  const countByRequest = (requestId: string) =>
    rowCount('SELECT count(*) AS n FROM channels WHERE create_request_id = $1', [requestId]);

  it('[REQ-channel-021.S7] a repeat after the channel was edited returns it unchanged', async () => {
    const first = await serviceB.createChannel(createInput('Macro Watch', 'req-7'));
    await serviceB.updateChannel({ channelId: first.id, name: 'Renamed Watch' });
    const again = await outcome(serviceB.createChannel(createInput('Macro Watch', 'req-7')));
    // N4: not CONFLICT because of the later edit.
    if (!again.ok) throw again.error;
    expect(again.value.id).toBe(first.id);
    expect(again.value.name).toBe('Renamed Watch');
    expect(await countByRequest('req-7')).toBe(1);
    // N5: the repeat did not re-apply the create payload.
    const stored = await serviceB.getChannel({ channelId: first.id });
    expect(stored.name).toBe('Renamed Watch');
  });

  it('[REQ-channel-021.S8] the stored create payload decides, not the channel current fields', async () => {
    const first = await serviceB.createChannel(createInput('Macro Watch S8', 'req-8'));
    await serviceB.updateChannel({ channelId: first.id, name: 'Renamed Watch S8' });
    await expect(
      serviceB.createChannel(createInput('Renamed Watch S8', 'req-8')),
    ).rejects.toMatchObject({
      name: 'ChannelRequestConflictError',
      message: 'Request req-8 already created a different channel',
    });
    expect(await countByRequest('req-8')).toBe(1);
  });
});

describe('REQ-channel-022 output-plan save is compare-and-set on its base (Postgres)', () => {
  /** `basePlan` is added to UpdateOutputPlanInput by green; the cast keeps red compiling. */
  function planSave(channelId: string, base: OutputPlan, salvage: 'ai' | 'manual') {
    return { channelId, types: base.types, salvage, basePlan: base } as UpdateOutputPlanInput;
  }

  it('[REQ-channel-022.S1] a stale tab plan save does not revert a step-review toggle', async () => {
    const ch = await finance();
    const p0 = ch.outputPlan; // tab B read the plan
    expect(approversOf(ch, 'script')).toContain('owner');
    await serviceB.setStepReview({ channelId: ch.id, step: 'script', mode: 'auto' }); // tab A

    const controller = new ChannelsController(serviceB);
    await expect(
      call(controller.updateOutputPlan(), planSave(ch.id, p0, 'manual')),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Output plan changed elsewhere' });

    // N1, N2: nothing written, A's approvers kept.
    let stored = await serviceB.getChannel({ channelId: ch.id });
    expect(approversOf(stored, 'script')).toEqual(approversOf(stored, 'script').map(() => 'agent'));
    expect(stored.outputPlan.salvage).toBe('ai');

    // M2: with the current plan as base the save goes through and keeps A's approvers.
    const p1 = stored.outputPlan;
    await call(controller.updateOutputPlan(), planSave(ch.id, p1, 'manual'));
    stored = await serviceB.getChannel({ channelId: ch.id });
    expect(stored.outputPlan.salvage).toBe('manual');
    expect(approversOf(stored, 'script')).toEqual(approversOf(stored, 'script').map(() => 'agent'));
  });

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

describe('REQ-channel-023 field-definitions save is compare-and-set on its level (Postgres)', () => {
  const levelOf = (detail: ChannelDetail, level: FieldLevel) =>
    detail.fieldDefinitions.filter((d) => d.level === level);
  const asInput = (d: FieldDefinition, extra: Partial<FieldDefinitionInput> = {}) =>
    ({
      key: d.key,
      label: d.label,
      kind: d.kind,
      filledBy: d.filledBy,
      instruction: d.instruction,
      givenTo: [...d.givenTo],
      ...extra,
    }) as FieldDefinitionInput;
  /** `baseDefinitions` is added to SetFieldDefinitionsInput by green; the cast keeps red compiling. */
  function defsSave(
    channelId: string,
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
    base: FieldDefinition[],
  ) {
    return { channelId, level, definitions, baseDefinitions: base } as SetFieldDefinitionsInput;
  }
  const activeLabels = (detail: ChannelDetail, level: FieldLevel) =>
    levelOf(detail, level)
      .filter((d) => !d.removed)
      .map((d) => d.label);

  it('[REQ-channel-023.S1] a stale tab definitions save does not revert a relabel', async () => {
    const ch = await finance();
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const read = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'series',
      definitions: [field('Arc')],
    });
    const e0 = levelOf(read, 'episode'); // tab B
    const s0 = levelOf(read, 'series');
    const hook = e0.find((d) => d.key === 'hook')!;
    const arc = s0.find((d) => d.key === 'arc')!;
    // tab A relabels Hook.
    await saveDefinitions(
      serviceB,
      defsSave(ch.id, 'episode', [asInput(hook, { label: 'Opening Hook' })], e0),
    );

    const controller = new ChannelsController(serviceB);
    await expect(
      call(
        controller.setFieldDefinitions(),
        defsSave(ch.id, 'episode', [asInput(hook), field('Angle')], e0),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Field definitions changed elsewhere' });
    let stored = await serviceB.getChannel({ channelId: ch.id });
    expect(
      levelOf(stored, 'episode')
        .filter((d) => !d.removed)
        .map((d) => [d.label, d.removed]),
    ).toEqual([['Opening Hook', false]]);
    expect(stored.fieldDefinitions.some((d) => d.key === 'angle')).toBe(false);

    // Only the targeted level is compared.
    await call(
      controller.setFieldDefinitions(),
      defsSave(ch.id, 'series', [asInput(arc), field('Season')], s0),
    );

    const e1 = levelOf(stored, 'episode');
    const openingHook = e1.find((d) => d.key === 'hook')!;
    await call(
      controller.setFieldDefinitions(),
      defsSave(ch.id, 'episode', [asInput(openingHook), field('Angle')], e1),
    );
    stored = await serviceB.getChannel({ channelId: ch.id });
    expect(activeLabels(stored, 'episode')).toEqual(['Opening Hook', 'Angle']);
    expect(activeLabels(stored, 'series')).toEqual(['Arc', 'Season']);
  });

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

  it('[REQ-channel-023.S3] a stale save does not revert another tab givenTo', async () => {
    const ch = await finance();
    const [x, y] = [ch.outputPlan.types[0]!.id, ch.outputPlan.types[1]!.id];
    const read = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook', { givenTo: [x] })],
    });
    const e0 = levelOf(read, 'episode'); // tab B
    const hook = e0[0]!;
    // tab A gives Hook to X and Y.
    await saveDefinitions(
      serviceB,
      defsSave(ch.id, 'episode', [asInput(hook, { givenTo: [x, y] })], e0),
    );

    const result = await outcome(
      saveDefinitions(serviceB, defsSave(ch.id, 'episode', [asInput(hook), field('Angle')], e0)),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ name: 'FieldDefinitionsChangedError' });
    }
    const stored = await serviceB.getChannel({ channelId: ch.id });
    expect(levelOf(stored, 'episode').find((d) => d.key === 'hook')?.givenTo).toEqual([x, y]);
    expect(stored.fieldDefinitions.some((d) => d.key === 'angle')).toBe(false);
  });
});
