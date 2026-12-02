import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ChannelDetail, FieldDefinition, FieldDefinitionInput } from '@aio/contract';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import {
  ChannelNotFoundError,
  ChannelRequestConflictError,
  FieldDefinitionsChangedError,
  InvalidFieldDefinitionError,
  InvalidFieldValueError,
  OutputPlanChangedError,
} from '../../domain/channel.js';
import { saveDefinitions } from '../../test/channel-saves.js';
import { createTestDatabase, type TestDatabase } from '../../test/pg-test-db.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import * as schema from './schema.js';

// Round 4 Postgres scenarios (docs/spec-standard.md §3; design.md → Concurrency matrix).
// Every race is a controlled interleaving: write A runs on the gated pool and is held right
// before its first write or locking statement ("held at its lock"); write B runs on the plain
// pool until it settles or waits on a lock; then A goes on.

let t: TestDatabase;
let serviceA: ChannelsService;
let serviceB: ChannelsService;

const deps = {
  idGenerator: { nextId: () => randomUUID() },
  clock: { now: () => new Date() },
};

beforeAll(async () => {
  t = await createTestDatabase();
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

function errorOf<T>(result: Outcome<T>): unknown {
  if (result.ok) throw new Error('expected the write to fail, but it succeeded');
  return result.error;
}

function valueOf<T>(result: Outcome<T>): T {
  if (!result.ok) throw result.error;
  return result.value;
}

function field(label: string, extra: Partial<FieldDefinitionInput> = {}): FieldDefinitionInput {
  return { label, kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], ...extra };
}

const asInput = (d: FieldDefinition, extra: Partial<FieldDefinitionInput> = {}) => ({
  key: d.key,
  label: d.label,
  kind: d.kind,
  filledBy: d.filledBy,
  instruction: d.instruction,
  givenTo: [...d.givenTo],
  ...extra,
});

const levelOf = (d: ChannelDetail, level: string) =>
  d.fieldDefinitions.filter((x) => x.level === level);

const get = (channelId: string) => serviceB.getChannel({ channelId });

const finance = (name = 'Anon Analyst') => serviceB.createChannel({ name, niche: 'finance' });

const typeNamed = (d: ChannelDetail, name: string) => {
  const type = d.outputPlan.types.find((x) => x.name === name);
  if (!type) throw new Error(`no output named ${name}`);
  return type;
};

const storedValues = (channelId: string, entityId = 'ep_1') =>
  serviceB.getFieldValues({ channelId, level: 'episode', entityId }).then((r) => r.values);

/** A plan save from a tab that holds the latest plan, without the named outputs. */
async function planWithout(channelId: string, ...names: string[]) {
  const d = await get(channelId);
  return serviceB.updateOutputPlan({
    channelId,
    types: d.outputPlan.types.filter((x) => !names.includes(x.name)),
    salvage: d.outputPlan.salvage,
    basePlan: d.outputPlan,
  });
}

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
// REQ-channel-021 M8–M10: applied migrations are never edited; 0004 fixes the data.

const DRIZZLE_DIR = resolve(import.meta.dirname, '../../../drizzle');

/** The SQL `0003` was applied with (commit 8a7a521), byte for byte. */
const ORIGINAL_0003 = 'ALTER TABLE "channels" ADD COLUMN "create_payload" jsonb;';

/** sha256 of every applied migration as it was applied (design.md → Definitions → Applied migration). */
const APPLIED = [
  {
    idx: 0,
    tag: '0000_abnormal_bloodstrike',
    when: 1795946602662,
    sha256: 'b6197520e6dc60236e39045ecb52f99d275c942e03fa32a6321140dc848b2a7e',
  },
  {
    idx: 1,
    tag: '0001_damp_tomas',
    when: 1795948921472,
    sha256: '27685046db82620c01eb7a1a0be29cc731e1951db90786e9c9d53630b1d86898',
  },
  {
    idx: 2,
    tag: '0002_channel_create_request_id',
    when: 1795964640837,
    sha256: 'a5ca9739e4cf3565376d9dff5f3c0cfc0009b945c922c295ceada5bf2091468a',
  },
  {
    idx: 3,
    tag: '0003_free_monster_badoon',
    when: 1795970040503,
    sha256: '5ad459b6d883e517d152c1b50efb98f8e6ffef98dccc0f5e9ed5a9f9ddba671c',
  },
] as const;

interface Journal {
  entries: Array<{ idx: number; tag: string; when: number }>;
}

const readJournal = (dir: string) =>
  JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')) as Journal;

describe('REQ-channel-021 applied migrations and the create-payload fix (Postgres)', () => {
  it('[REQ-channel-021.S15] applied migrations are never edited', () => {
    for (const applied of APPLIED) {
      const sql = readFileSync(join(DRIZZLE_DIR, `${applied.tag}.sql`));
      expect(createHash('sha256').update(sql).digest('hex'), applied.tag).toBe(applied.sha256);
    }
    expect(readFileSync(join(DRIZZLE_DIR, '0003_free_monster_badoon.sql'), 'utf8')).toBe(
      ORIGINAL_0003,
    );
    const entries = readJournal(DRIZZLE_DIR).entries;
    expect(
      entries.slice(0, APPLIED.length).map(({ idx, tag, when }) => ({ idx, tag, when })),
    ).toEqual(APPLIED.map(({ idx, tag, when }) => ({ idx, tag, when })));
    for (let i = 1; i < entries.length; i += 1) {
      expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    }
  });

  it('[REQ-channel-021.S14] a database that already ran the original 0003 is backfilled by 0004', async () => {
    // The migrations folder as it was when the original 0003 was applied: 0000–0003, with
    // 0003 holding exactly its original SQL.
    const upTo0003 = mkdtempSync(join(tmpdir(), 'aio-mig-0003-'));
    cpSync(DRIZZLE_DIR, upTo0003, { recursive: true });
    const journal = readJournal(DRIZZLE_DIR);
    writeFileSync(
      join(upTo0003, 'meta/_journal.json'),
      JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx <= 3) }),
    );
    writeFileSync(join(upTo0003, '0003_free_monster_badoon.sql'), ORIGINAL_0003);

    const baseUrl = process.env.DATABASE_URL!;
    const name = `aio_test_mig4_${process.pid}_${randomBytes(4).toString('hex')}`;
    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.end();
    const url = new URL(baseUrl);
    url.pathname = `/${name}`;
    const pool = new pg.Pool({ connectionString: url.toString() });
    try {
      const db = drizzle(pool, { schema });
      await migrate(db, { migrationsFolder: upTo0003 });
      await pool.query(
        `INSERT INTO channels (id, name, niche, description, language, create_request_id, create_payload)
         VALUES ('ch_null', 'Macro Watch', 'finance', '', 'English', 'req-null', NULL),
                ('ch_str', 'Str Watch', 'finance', '', 'English', 'req-str',
                 to_jsonb('{"name":"Str Watch","niche":"finance","description":"","language":"English"}'::text)),
                ('ch_obj', 'Renamed Obj', 'finance', '', 'English', 'req-obj',
                 '{"name":"Obj Watch","niche":"finance","description":"","language":"English"}'::jsonb)`,
      );

      await migrate(db, { migrationsFolder: DRIZZLE_DIR });

      const rows = (
        await pool.query(
          `SELECT id, jsonb_typeof(create_payload) AS kind, create_payload AS payload
           FROM channels ORDER BY id`,
        )
      ).rows as Array<{ id: string; kind: string | null; payload: unknown }>;
      const payload = (n: string) => ({
        name: n,
        niche: 'finance',
        description: '',
        language: 'English',
      });
      // M8 / M9 / N9: no NULL and no string payload is left; N10: the object payload is unchanged.
      expect(rows).toEqual([
        { id: 'ch_null', kind: 'object', payload: payload('Macro Watch') },
        { id: 'ch_obj', kind: 'object', payload: payload('Obj Watch') },
        { id: 'ch_str', kind: 'object', payload: payload('Str Watch') },
      ]);

      const service = new ChannelsService({
        ...deps,
        channelRepository: new DrizzleChannelRepository(db),
      });
      const repeat = (n: string, requestId: string) =>
        service.createChannel({ name: n, niche: 'finance', requestId });
      expect((await repeat('Macro Watch', 'req-null')).id).toBe('ch_null');
      expect((await repeat('Str Watch', 'req-str')).id).toBe('ch_str');
      const obj = await repeat('Obj Watch', 'req-obj');
      expect([obj.id, obj.name]).toEqual(['ch_obj', 'Renamed Obj']);
      await expect(repeat('Renamed Obj', 'req-obj')).rejects.toBeInstanceOf(
        ChannelRequestConflictError,
      );
      expect(
        ((await pool.query('SELECT count(*)::int AS n FROM channels')).rows[0] as { n: number }).n,
      ).toBe(3);
    } finally {
      await pool.end();
      rmSync(upTo0003, { recursive: true, force: true });
      const cleanup = new pg.Client({ connectionString: baseUrl });
      await cleanup.connect();
      await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await cleanup.end();
    }
  });
});
