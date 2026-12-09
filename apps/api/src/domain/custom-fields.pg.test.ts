import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createChannelsPgContext,
  asInput,
  field,
  levelOf,
  type ChannelsPgContext,
} from '../testing/channel-pg-helpers.js';
import { saveDefinitions } from '../testing/channel-saves.js';
import { interleave } from '../testing/pg-test-db.js';

let ctx: ChannelsPgContext;
beforeAll(async () => {
  ctx = await createChannelsPgContext();
}, 60_000);
afterAll(async () => {
  await ctx?.close();
});

describe('field ownership in Postgres', () => {
  async function seedSeries(channelId: string, id: string): Promise<string> {
    await ctx.t.pool.query(`INSERT INTO series (id, channel_id, title) VALUES ($1, $2, $3)`, [
      id,
      channelId,
      'Series',
    ]);
    return id;
  }

  it('[REQ-series-002.S3] [REQ-series-ui-004.S5] rejects a mixed agent patch atomically', async () => {
    const channel = await ctx.serviceB.createChannel({ name: 'Atomic gate', niche: 'custom' });
    await saveDefinitions(ctx.serviceB, {
      channelId: channel.id,
      level: 'series',
      definitions: [field('AI note', { filledBy: 'ai' }), field('Owner note')],
    });
    const seriesId = await seedSeries(channel.id, 'ser-1');
    const input = { channelId: channel.id, level: 'series' as const, entityId: seriesId };
    await ctx.serviceB.setFieldValues(
      { ...input, values: { 'ai-note': 'owner value', 'owner-note': 'private' } },
      { actor: 'owner' },
    );
    await expect(
      ctx.serviceB.setFieldValues(
        { ...input, values: { 'ai-note': 'agent value', 'owner-note': null } },
        { actor: 'agent' },
      ),
    ).rejects.toMatchObject({
      name: 'FieldOwnerOnlyError',
      code: 'FIELD_OWNER_ONLY',
      keys: ['owner-note'],
    });
    expect((await ctx.serviceB.getFieldValues(input)).values).toEqual({
      'ai-note': 'owner value',
      'owner-note': 'private',
    });
  });

  it('[REQ-channel-011.S6] rejects a channel owner-field clear', async () => {
    const channel = await ctx.serviceB.createChannel({ name: 'Channel gate', niche: 'custom' });
    await saveDefinitions(ctx.serviceB, {
      channelId: channel.id,
      level: 'channel',
      definitions: [field('Tagline')],
    });
    const input = { channelId: channel.id, level: 'channel' as const, entityId: channel.id };
    await ctx.serviceB.setFieldValues(
      { ...input, values: { tagline: 'owner value' } },
      { actor: 'owner' },
    );
    await expect(
      ctx.serviceB.setFieldValues({ ...input, values: { tagline: null } }, { actor: 'agent' }),
    ).rejects.toMatchObject({
      name: 'FieldOwnerOnlyError',
      code: 'FIELD_OWNER_ONLY',
      keys: ['tagline'],
    });
    expect((await ctx.serviceB.getFieldValues(input)).values).toEqual({ tagline: 'owner value' });
  });

  it('[REQ-series-002.S4] a definition flip commits while the agent write is held', async () => {
    const channel = await ctx.serviceB.createChannel({ name: 'Race gate', niche: 'custom' });
    const saved = await saveDefinitions(ctx.serviceB, {
      channelId: channel.id,
      level: 'series',
      definitions: [field('AI note', { filledBy: 'ai' })],
    });
    const defs = levelOf(saved, 'series');
    const seriesId = await seedSeries(channel.id, 'ser-2');
    const input = { channelId: channel.id, level: 'series' as const, entityId: seriesId };
    await ctx.serviceB.setFieldValues(
      { ...input, values: { 'ai-note': 'before' } },
      { actor: 'owner' },
    );
    const { a, b } = await interleave(
      ctx.t,
      () =>
        ctx.serviceA.setFieldValues(
          { ...input, values: { 'ai-note': 'after' } },
          { actor: 'agent' },
        ),
      () =>
        saveDefinitions(ctx.serviceB, {
          channelId: channel.id,
          level: 'series',
          baseDefinitions: defs,
          definitions: defs.map((d) => asInput(d, { filledBy: 'owner' })),
        }),
    );
    expect(b.ok).toBe(true);
    expect(a).toMatchObject({
      ok: false,
      error: { name: 'FieldOwnerOnlyError', code: 'FIELD_OWNER_ONLY', keys: ['ai-note'] },
    });
    expect((await ctx.serviceB.getFieldValues(input)).values).toEqual({ 'ai-note': 'before' });
  });

  it('[REQ-series-002.S4] an agent write commits while the definition flip is held', async () => {
    const channel = await ctx.serviceB.createChannel({ name: 'Write first', niche: 'custom' });
    const saved = await saveDefinitions(ctx.serviceB, {
      channelId: channel.id,
      level: 'series',
      definitions: [field('AI note', { filledBy: 'ai' })],
    });
    const defs = levelOf(saved, 'series');
    const seriesId = await seedSeries(channel.id, 'ser-3');
    const input = { channelId: channel.id, level: 'series' as const, entityId: seriesId };
    const { a, b } = await interleave(
      ctx.t,
      () =>
        saveDefinitions(ctx.serviceA, {
          channelId: channel.id,
          level: 'series',
          baseDefinitions: defs,
          definitions: defs.map((d) => asInput(d, { filledBy: 'owner' })),
        }),
      () =>
        ctx.serviceB.setFieldValues(
          { ...input, values: { 'ai-note': 'agent value' } },
          { actor: 'agent' },
        ),
    );
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect((await ctx.serviceB.getFieldValues(input)).values).toEqual({ 'ai-note': 'agent value' });
    expect(levelOf(await ctx.get(channel.id), 'series')[0]?.filledBy).toBe('owner');
  });
});
