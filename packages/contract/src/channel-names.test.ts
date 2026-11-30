import { describe, expect, it } from 'vitest';
import { CreateChannelInputSchema, UpdateChannelInputSchema } from './channel-schemas.js';

/**
 * Channel-name rules (REQ-channel-001 M3, N1; REQ-channel-002 M1, N3).
 *
 * `min(1)` was removed from the name schema so a blank name reaches the service, which rejects it
 * with `"Channel name is required"` and a `BAD_REQUEST` the owner can read, instead of a generic
 * input-validation error (channel-schemas.ts → ChannelNameSchema). These tests pin what the
 * schema promises on its own: trimming, the 120-character limit on both create and update, and
 * that a missing name fails while a blank one passes through to that service check.
 */

const create = (name) => CreateChannelInputSchema.safeParse({ name, niche: 'finance' });
const update = (name) => UpdateChannelInputSchema.safeParse({ channelId: 'ch_1', name });

describe('channel name: trimming', () => {
  it('[REQ-channel-001.S1] a create input is paid in trimmed so the service stores "Anon Analyst"', () => {
    const result = create('  Anon Analyst  ');
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('Anon Analyst');
  });

  it('[REQ-channel-002.S1] an update input is trimmed too', () => {
    const result = update('  Macro Brief  ');
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('Macro Brief');
  });
});

describe('channel name: 120-character limit', () => {
  it('[REQ-channel-001.S1] accepts exactly 120 characters on create, trimmed as stored', () => {
    const result = create(`  ${'a'.repeat(120)}  `);
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('a'.repeat(120));
  });

  it('[REQ-channel-001.N2] rejects 121 characters on create', () => {
    const result = create('a'.repeat(121));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['too_big']);
  });

  it('[REQ-channel-002.M1] accepts exactly 120 characters on update and rejects 121', () => {
    const accepted = update(`  ${'b'.repeat(120)}  `);
    expect(accepted.success).toBe(true);
    expect(accepted.data?.name).toBe('b'.repeat(120));

    const rejected = update('b'.repeat(121));
    expect(rejected.success).toBe(false);
    expect(rejected.error?.issues.map((issue) => issue.code)).toEqual(['too_big']);
  });

  it('[REQ-channel-002.M1] counts the 120-character limit after trimming, not before', () => {
    const result = update(`   ${'c'.repeat(120)}   `);
    expect(result.success).toBe(true);
    expect(result.data?.name).toHaveLength(120);
  });
});

describe('channel name: missing and blank', () => {
  it('[REQ-channel-001.N1] a create without a name does not pass the schema', () => {
    const result = CreateChannelInputSchema.safeParse({ niche: 'finance' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['name']]);
  });

  it('[REQ-channel-001.N1] a blank name passes the schema: the service rejects it with "Channel name is required"', () => {
    for (const blank of ['', '   ', '\t\n ']) {
      const created = create(blank);
      expect(created.success).toBe(true);
      expect(created.data?.name).toBe('');

      const updated = update(blank);
      expect(updated.success).toBe(true);
      expect(updated.data?.name).toBe('');
    }
  });

  it('[REQ-channel-002.N3] an update without a name leaves the field out instead of failing', () => {
    const result = UpdateChannelInputSchema.safeParse({ channelId: 'ch_1', language: 'German' });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('name');
  });
});
