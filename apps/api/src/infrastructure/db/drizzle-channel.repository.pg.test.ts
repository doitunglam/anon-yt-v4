import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
import { call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { ChannelRequestConflictError } from '../../domain/channel.js';
import { ChannelsController } from '../../interface/channels.controller.js';
import {
  asInput,
  createChannelsPgContext,
  field,
  levelOf,
  outcome,
  type ChannelsPgContext,
} from '../../testing/channel-pg-helpers.js';
import { saveDefinitions, savePlan } from '../../testing/channel-saves.js';
import { createInMemoryChannels } from '../../testing/in-memory-channels.js';
import type { TestDatabase } from '../../testing/pg-test-db.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import * as schema from './schema.js';

let ctx: ChannelsPgContext;
let t: TestDatabase;
let serviceB: ChannelsService;
let repoB: DrizzleChannelRepository;
let rowCount: ChannelsPgContext['rowCount'];
let get: ChannelsPgContext['get'];
let finance: ChannelsPgContext['finance'];

beforeAll(async () => {
  ctx = await createChannelsPgContext();
  ({ t, serviceB, repoB, rowCount, get, finance } = ctx);
}, 60_000);

afterAll(async () => {
  await ctx?.close();
});

const approversOf = (detail: ChannelDetail, step: string) =>
  detail.outputPlan.types.filter((x) => x.step === step).map((x) => x.approver);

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
    await t.pool.query(`INSERT INTO series (id, channel_id, title) VALUES ($1, $2, $3)`, [
      'se_1',
      ch1.id,
      'Series 1',
    ]);
    await t.pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
       VALUES ($1, $2, $3, 1, 'Episode 1', 'Q1?', 'P1', 'planned')`,
      ['ep_1', 'se_1', ch1.id],
    );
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

describe('REQ-channel-021 create is idempotent per request (Postgres)', () => {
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
        idGenerator: { nextId: () => randomUUID() },
        clock: { now: () => new Date() },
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
