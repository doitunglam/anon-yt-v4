import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  ChannelDetail,
  FieldDefinition,
  FieldDefinitionInput,
  OutputPlan,
  SetFieldDefinitionsInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import { call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { ChannelRequestConflictError } from '../../domain/channel.js';
import { ChannelsController } from '../../interface/channels.controller.js';
import { saveDefinitions, savePlan } from '../../test/channel-saves.js';
import { createInMemoryChannels } from '../../test/in-memory-channels.js';
import { createTestDatabase, type TestDatabase } from '../../test/pg-test-db.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import * as schema from './schema.js';

// Round 3 Postgres scenarios (docs/spec-standard.md §3). Every race is a controlled
// interleaving: write A runs on the gated pool and is held right before its first write or
// locking statement; write B runs on the plain pool until it settles or waits on a lock.

let t: TestDatabase;
let serviceA: ChannelsService;
let serviceB: ChannelsService;
let repoB: DrizzleChannelRepository;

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
  repoB = new DrizzleChannelRepository(t.db);
  serviceB = new ChannelsService({ ...deps, channelRepository: repoB });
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

/** A runs until its first write or locking statement, B commits (or blocks), then A goes on. */
async function interleave<A, B>(
  a: () => Promise<A>,
  b: () => Promise<B>,
): Promise<{ a: Outcome<A>; b: Outcome<B> }> {
  const { reached, release } = t.gate.arm();
  const aResult = outcome(a());
  await Promise.race([reached, aResult]);
  const bPromise = b();
  const bResult = outcome(bPromise);
  await t.settledOrBlocked(bPromise);
  release();
  const resultA = await aResult;
  t.gate.disarm();
  return { a: resultA, b: await bResult };
}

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

async function finance(name = 'Anon Analyst'): Promise<ChannelDetail> {
  return serviceB.createChannel({ name, niche: 'finance' });
}

const get = (channelId: string) => serviceB.getChannel({ channelId });

describe('REQ-channel-011 value patches (Postgres)', () => {
  it('[REQ-channel-011.S5] clearing a value removes it from storage and the response is what is stored', async () => {
    const ch = await finance();
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'channel',
      definitions: [field('Tagline'), field('Sign-off')],
    });
    await serviceB.setFieldValues({
      channelId: ch.id,
      level: 'channel',
      entityId: ch.id,
      values: { tagline: 'x', 'sign-off': 'y' },
    });

    const res = await serviceB.setFieldValues({
      channelId: ch.id,
      level: 'channel',
      entityId: ch.id,
      values: { tagline: null },
    });

    const stored = await serviceB.getFieldValues({
      channelId: ch.id,
      level: 'channel',
      entityId: ch.id,
    });
    expect(stored.values).toEqual({ 'sign-off': 'y' });
    expect((await get(ch.id)).channelFieldValues).toEqual({ 'sign-off': 'y' });
    expect(res.values).toEqual(stored.values);
  });
});

describe('REQ-channel-016 value patches racing on one entity (Postgres, controlled interleaving)', () => {
  async function episodeWithBoth() {
    const ch = await finance();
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

describe('REQ-channel-020 plan saves and field definitions (Postgres)', () => {
  it('[REQ-channel-020.S4] plan saves never duplicate field definitions', async () => {
    const ch = await finance();
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'channel',
      definitions: [field('Tagline')],
    });
    const series = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'series',
      definitions: [field('Arc'), field('Old Arc')],
    });
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'series',
      definitions: [asInput(levelOf(series, 'series')[0]!)],
    });
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const before = (await get(ch.id)).fieldDefinitions;

    for (const salvage of ['manual', 'ai'] as const) {
      const read = await get(ch.id);
      await serviceB.updateOutputPlan({
        channelId: ch.id,
        types: read.outputPlan.types,
        salvage,
        basePlan: read.outputPlan,
      });
    }

    const after = await get(ch.id);
    const keys = after.fieldDefinitions.map((d) => d.key);
    expect(new Set(keys).size, `keys ${keys.join(',')}`).toBe(keys.length);
    expect(after.fieldDefinitions).toEqual(before);
    expect(
      levelOf(after, 'episode')
        .filter((d) => !d.removed)
        .map((d) => d.label),
    ).toEqual(['Hook']);
  });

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

  it('[REQ-channel-020.S7] removing the only output a field is given to leaves one removed definition', async () => {
    const ch = await finance();
    const x = ch.outputPlan.types[0]!;
    await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook', { givenTo: [x.id] })],
    });
    const read = await get(ch.id);
    await serviceB.updateOutputPlan({
      channelId: ch.id,
      types: read.outputPlan.types.slice(1),
      salvage: read.outputPlan.salvage,
      basePlan: read.outputPlan,
    });
    const stored = await get(ch.id);
    expect(levelOf(stored, 'episode')).toContainEqual(
      expect.objectContaining({ key: 'hook', removed: true, givenTo: [] }),
    );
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

describe('REQ-channel-022 plan saves need a base and replace exactly (Postgres)', () => {
  it('[REQ-channel-022.S4] a plan save without basePlan is rejected', async () => {
    const ch = await finance();
    const controller = new ChannelsController(serviceB);
    const input = {
      channelId: ch.id,
      types: ch.outputPlan.types.slice(1),
      salvage: 'manual',
    } as UpdateOutputPlanInput;
    await expect(call(controller.updateOutputPlan(), input)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    const stored = await get(ch.id);
    expect(stored.outputPlan.types).toHaveLength(14);
    expect(stored.outputPlan.salvage).toBe('ai');
    expect(stored.updatedAt).toBe(ch.updatedAt);
  });

  it('[REQ-channel-022.S5] a plan save replaces the plan exactly', async () => {
    const ch = await finance();
    const p0 = ch.outputPlan;
    const sent = p0.types
      .filter((x) => x.kind !== 'shorts')
      .map((x) => (x.kind === 'script' ? { ...x, approver: 'agent' as const } : x));
    await serviceB.updateOutputPlan({
      channelId: ch.id,
      types: sent,
      salvage: p0.salvage,
      basePlan: p0,
    });
    const stored = await get(ch.id);
    expect(stored.outputPlan.types.map((x) => x.id)).toEqual(sent.map((x) => x.id));
    expect(stored.outputPlan.types.find((x) => x.kind === 'script')?.approver).toBe('agent');
    for (const x of stored.outputPlan.types.filter((y) => y.kind !== 'script')) {
      expect(x).toEqual(p0.types.find((o) => o.id === x.id));
    }
  });

  it('[REQ-channel-022.S6] settings key order does not make a plan conflict', async () => {
    const ch = await finance();
    const withSettings = ch.outputPlan.types.map((x) =>
      x.kind === 'script'
        ? { ...x, settings: { words: 900, tone: { pace: 'slow', mood: 'dry' } } }
        : x,
    );
    await savePlan(serviceB, { channelId: ch.id, types: withSettings, salvage: 'ai' });
    const p1 = (await get(ch.id)).outputPlan;
    // Same settings, keys in the reverse order of what was read back.
    const reorder = (plan: OutputPlan, words: number): OutputPlan => ({
      salvage: plan.salvage,
      types: plan.types.map((x) => {
        if (x.kind !== 'script') return x;
        const tone = x.settings.tone as Record<string, unknown>;
        const toneReversed = Object.fromEntries(Object.entries(tone).reverse());
        const entries = Object.entries({ ...x.settings, tone: toneReversed, words }).reverse();
        return { ...x, settings: Object.fromEntries(entries) };
      }),
    });

    const first = await outcome(
      serviceB.updateOutputPlan({
        channelId: ch.id,
        types: p1.types,
        salvage: 'manual',
        basePlan: reorder(p1, 900),
      }),
    );
    expect(first.ok ? 'ok' : String(first.error)).toBe('ok');
    const stored = await get(ch.id);
    expect(stored.outputPlan.salvage).toBe('manual');

    await expect(
      serviceB.updateOutputPlan({
        channelId: ch.id,
        types: stored.outputPlan.types,
        salvage: 'ai',
        basePlan: reorder(stored.outputPlan, 901),
      }),
    ).rejects.toMatchObject({ name: 'OutputPlanChangedError' });
    expect((await get(ch.id)).outputPlan.salvage).toBe('manual');
  });
});

describe('REQ-channel-023 definitions saves need a base (Postgres)', () => {
  it('[REQ-channel-023.S6] a definitions save without baseDefinitions is rejected', async () => {
    const ch = await finance();
    const d = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const hook = levelOf(d, 'episode').find((x) => x.key === 'hook')!;
    const controller = new ChannelsController(serviceB);
    const input = {
      channelId: ch.id,
      level: 'episode',
      definitions: [{ ...asInput(hook), label: 'Opening Hook' }, field('Angle')],
    } as SetFieldDefinitionsInput;
    await expect(call(controller.setFieldDefinitions(), input)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    const stored = await get(ch.id);
    expect(
      levelOf(stored, 'episode')
        .filter((x) => !x.removed)
        .map((x) => [x.key, x.label, x.removed]),
    ).toEqual([['hook', 'Hook', false]]);
    expect(stored.fieldDefinitions.some((x) => x.key === 'angle')).toBe(false);
  });

  it('[REQ-channel-023.S7] givenTo order does not make a definitions conflict', async () => {
    const ch = await finance();
    const script = ch.outputPlan.types.find((x) => x.kind === 'script')!;
    const shorts = ch.outputPlan.types.find((x) => x.kind === 'shorts')!;
    const d = await saveDefinitions(serviceB, {
      channelId: ch.id,
      level: 'episode',
      definitions: [field('Hook', { givenTo: [script.id, shorts.id] })],
    });
    const e0 = levelOf(d, 'episode');
    const hook = e0.find((x) => x.key === 'hook')!;
    await serviceB.setFieldDefinitions({
      channelId: ch.id,
      level: 'episode',
      definitions: [{ ...asInput(hook), label: 'Opening Hook' }],
      baseDefinitions: e0.map((x) => ({ ...x, givenTo: [...x.givenTo].reverse() })),
    });
    expect(
      levelOf(await get(ch.id), 'episode')
        .filter((x) => !x.removed)
        .map((x) => x.label),
    ).toEqual(['Opening Hook']);
  });
});

describe('REQ-channel-021 create payload storage (Postgres)', () => {
  it('[REQ-channel-021.S12] the create payload is stored as a jsonb object', async () => {
    const created = await serviceB.createChannel({
      name: ' Macro Watch ',
      niche: 'finance',
      requestId: `req-12-${randomUUID()}`,
    });
    const res = await t.pool.query(
      `SELECT jsonb_typeof(create_payload) AS kind, create_payload AS payload FROM channels WHERE id = $1`,
      [created.id],
    );
    const row = res.rows[0] as { kind: string; payload: unknown };
    expect(row.kind).toBe('object');
    expect(row.payload).toEqual({
      name: 'Macro Watch',
      niche: 'finance',
      description: '',
      language: 'English',
    });
  });

  it('[REQ-channel-021.S13] the migrations backfill the create payload of older channels', async () => {
    const drizzleDir = resolve(import.meta.dirname, '../../../drizzle');
    const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>;
    };
    const upTo0002 = mkdtempSync(join(tmpdir(), 'aio-mig-'));
    cpSync(drizzleDir, upTo0002, { recursive: true });
    writeFileSync(
      join(upTo0002, 'meta/_journal.json'),
      JSON.stringify({
        ...journal,
        entries: journal.entries.filter((e) => !/^000[3-9]|^00[1-9]\d/.test(e.tag)),
      }),
    );

    const baseUrl = process.env.DATABASE_URL!;
    const name = `aio_test_mig_${process.pid}_${randomBytes(4).toString('hex')}`;
    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.end();
    const url = new URL(baseUrl);
    url.pathname = `/${name}`;
    const pool = new pg.Pool({ connectionString: url.toString() });
    try {
      const db = drizzle(pool, { schema });
      await migrate(db, { migrationsFolder: upTo0002 });
      await pool.query(
        `INSERT INTO channels (id, name, niche, description, language, create_request_id)
         VALUES ('ch_old', 'Macro Watch', 'finance', '', 'English', 'req-13'),
                ('ch_nokey', 'No Key', 'custom', 'Plain.', 'German', NULL)`,
      );

      await migrate(db, { migrationsFolder: drizzleDir });

      const rows = (
        await pool.query(
          `SELECT id, jsonb_typeof(create_payload) AS kind, create_payload AS payload
           FROM channels ORDER BY id`,
        )
      ).rows as Array<{ id: string; kind: string | null; payload: unknown }>;
      expect(rows).toEqual([
        {
          id: 'ch_nokey',
          kind: 'object',
          payload: { name: 'No Key', niche: 'custom', description: 'Plain.', language: 'German' },
        },
        {
          id: 'ch_old',
          kind: 'object',
          payload: { name: 'Macro Watch', niche: 'finance', description: '', language: 'English' },
        },
      ]);

      const service = new ChannelsService({
        channelRepository: new DrizzleChannelRepository(db),
        idGenerator: { nextId: () => randomUUID() },
        clock: { now: () => new Date() },
      });
      await service.updateChannel({ channelId: 'ch_old', name: 'Renamed Watch' });
      const repeat = await service.createChannel({
        name: 'Macro Watch',
        niche: 'finance',
        requestId: 'req-13',
      });
      expect(repeat.id).toBe('ch_old');
      expect(repeat.name).toBe('Renamed Watch');
      await expect(
        service.createChannel({ name: 'Renamed Watch', niche: 'finance', requestId: 'req-13' }),
      ).rejects.toBeInstanceOf(ChannelRequestConflictError);
    } finally {
      await pool.end();
      rmSync(upTo0002, { recursive: true, force: true });
      const cleanup = new pg.Client({ connectionString: baseUrl });
      await cleanup.connect();
      await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await cleanup.end();
    }
  });
});

describe('REQ-channel-024 one required write port (Postgres)', () => {
  it('[REQ-channel-024.S1] the Drizzle repository implements every required write method', () => {
    for (const method of [
      'update',
      'updateOutputPlan',
      'setStepReview',
      'updateFieldDefinitions',
      'setFieldValues',
    ] as const) {
      expect(typeof repoB[method], method).toBe('function');
    }
  });

  it('[REQ-channel-024.S3] the in-memory and the Postgres repository give the same results', async () => {
    async function run(service: ChannelsService) {
      const ch = await service.createChannel({ name: 'Same', niche: 'finance' });
      const x = ch.outputPlan.types[0]!;
      await saveDefinitions(service, {
        channelId: ch.id,
        level: 'channel',
        definitions: [field('Tagline')],
      });
      await saveDefinitions(service, {
        channelId: ch.id,
        level: 'series',
        definitions: [field('Arc')],
      });
      await saveDefinitions(service, {
        channelId: ch.id,
        level: 'episode',
        definitions: [field('Hook', { givenTo: [x.id] })],
      });
      await service.setFieldValues({
        channelId: ch.id,
        level: 'channel',
        entityId: ch.id,
        values: { tagline: 'x' },
      });
      const stale = await service.getChannel({ channelId: ch.id });
      const steps: Array<() => Promise<unknown>> = [
        () =>
          savePlan(service, { channelId: ch.id, types: stale.outputPlan.types, salvage: 'manual' }),
        () =>
          savePlan(service, {
            channelId: ch.id,
            types: stale.outputPlan.types.slice(1),
            salvage: 'manual',
          }),
        () =>
          service.updateOutputPlan({
            channelId: ch.id,
            types: stale.outputPlan.types,
            salvage: 'ai',
            basePlan: stale.outputPlan,
          }),
        () =>
          service.setFieldDefinitions({
            channelId: ch.id,
            level: 'episode',
            definitions: [field('Angle')],
            baseDefinitions: levelOf(stale, 'episode'),
          }),
        () =>
          service.setFieldValues({
            channelId: ch.id,
            level: 'channel',
            entityId: ch.id,
            values: { tagline: null },
          }),
      ];
      const outcomes: string[] = [];
      for (const step of steps) {
        const o = await outcome(step());
        outcomes.push(o.ok ? 'ok' : ((o.error as Error).name ?? 'error'));
      }
      const end = await service.getChannel({ channelId: ch.id });
      return {
        outcomes,
        definitions: end.fieldDefinitions.map((d) => [
          d.key,
          d.label,
          d.level,
          d.removed,
          d.givenTo.length,
        ]),
        salvage: end.outputPlan.salvage,
        typeCount: end.outputPlan.types.length,
        values: end.channelFieldValues,
      };
    }

    const memory = await run(createInMemoryChannels().service);
    const postgres = await run(serviceB);
    expect(memory).toEqual(postgres);
    expect(postgres.outcomes).toEqual([
      'ok',
      'ok',
      'OutputPlanChangedError',
      'FieldDefinitionsChangedError',
      'ok',
    ]);
    expect(postgres.values).toEqual({});
  });
});
