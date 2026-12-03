import { describe, expect, it } from 'vitest';
import {
  countSentences,
  CreateChannelInputSchema,
  LeanDescriptionSchema,
  UpdateChannelInputSchema,
} from './channel-schemas.js';
import { SetFieldDefinitionsInputSchema, UpdateOutputPlanInputSchema } from './index.js';

describe('countSentences & LeanDescriptionSchema', () => {
  it('[REQ-channel-002.S2] does not split on decimals or dotted abbreviations in finance descriptions', () => {
    expect(countSentences('CPI hit 3.1%.')).toBe(1);
    expect(countSentences('Fed held rates at 5.25% while Core PCE hit 2.8%.')).toBe(1);
    expect(
      countSentences('U.S. CPI hit 3.1% vs. 2.9% expected. Core PCE was 2.8%. Fed held at 5.25%.'),
    ).toBe(3);
    expect(countSentences('Covers S&P 500, e.g. Apple Inc. filings, in plain English.')).toBe(1);

    expect(
      LeanDescriptionSchema.safeParse(
        'U.S. CPI hit 3.1% vs. 2.9% expected. Core PCE was 2.8%. Fed held at 5.25%.',
      ).success,
    ).toBe(true);
  });

  it('still rejects descriptions with more than 3 real sentences', () => {
    expect(countSentences('CPI hit 3.1%. PCE hit 2.8%. GDP grew 2.1%. Jobs beat.')).toBe(4);
    expect(
      LeanDescriptionSchema.safeParse('CPI hit 3.1%. PCE hit 2.8%. GDP grew 2.1%. Jobs beat.')
        .success,
    ).toBe(false);
  });
});

// Round 3 (D7): whole-collection saves carry the state they were based on. The API rejects a
// save without it as an input validation error (oRPC BAD_REQUEST).

describe('REQ-channel-022 / REQ-channel-023 bases are required', () => {
  it('[REQ-channel-022.S4] a plan save without basePlan does not pass the input schema', () => {
    const input = {
      channelId: 'ch_1',
      salvage: 'manual',
      types: [{ name: 'Sponsor Read', kind: 'document', step: 'script', approver: 'owner' }],
    };
    expect(UpdateOutputPlanInputSchema.safeParse(input).success).toBe(false);
    expect(
      UpdateOutputPlanInputSchema.safeParse({ ...input, basePlan: { types: [], salvage: 'ai' } })
        .success,
    ).toBe(true);
  });

  it('[REQ-channel-023.S6] a definitions save without baseDefinitions does not pass the input schema', () => {
    const input = {
      channelId: 'ch_1',
      level: 'episode',
      definitions: [{ label: 'Hook', kind: 'text', filledBy: 'owner' }],
    };
    expect(SetFieldDefinitionsInputSchema.safeParse(input).success).toBe(false);
    expect(
      SetFieldDefinitionsInputSchema.safeParse({ ...input, baseDefinitions: [] }).success,
    ).toBe(true);
  });
});

/**
 * Channel-name rules (REQ-channel-001 M3, N1; REQ-channel-002 M1, N3).
 *
 * `min(1)` was removed from the name schema so a blank name reaches the service, which rejects it
 * with `"Channel name is required"` and a `BAD_REQUEST` the owner can read, instead of a generic
 * input-validation error (channel-schemas.ts → ChannelNameSchema). These tests pin what the
 * schema promises on its own: trimming, the 120-character limit on both create and update, and
 * that a missing name fails while a blank one passes through to that service check.
 */

const createChannel = (name: string) =>
  CreateChannelInputSchema.safeParse({ name, niche: 'finance' });
const updateChannel = (name: string) =>
  UpdateChannelInputSchema.safeParse({ channelId: 'ch_1', name });

describe('channel name: trimming', () => {
  it('[REQ-channel-001.S1] a create input is paid in trimmed so the service stores "Anon Analyst"', () => {
    const result = createChannel('  Anon Analyst  ');
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('Anon Analyst');
  });

  it('[REQ-channel-002.S1] an update input is trimmed too', () => {
    const result = updateChannel('  Macro Brief  ');
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('Macro Brief');
  });
});

describe('channel name: 120-character limit', () => {
  it('[REQ-channel-001.S1] accepts exactly 120 characters on create, trimmed as stored', () => {
    const result = createChannel(`  ${'a'.repeat(120)}  `);
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('a'.repeat(120));
  });

  it('[REQ-channel-001.N2] rejects 121 characters on create', () => {
    const result = createChannel('a'.repeat(121));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['too_big']);
  });

  it('[REQ-channel-002.M1] accepts exactly 120 characters on update and rejects 121', () => {
    const accepted = updateChannel(`  ${'b'.repeat(120)}  `);
    expect(accepted.success).toBe(true);
    expect(accepted.data?.name).toBe('b'.repeat(120));

    const rejected = updateChannel('b'.repeat(121));
    expect(rejected.success).toBe(false);
    expect(rejected.error?.issues.map((issue) => issue.code)).toEqual(['too_big']);
  });

  it('[REQ-channel-002.M1] counts the 120-character limit after trimming, not before', () => {
    const result = updateChannel(`   ${'c'.repeat(120)}   `);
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
      const created = createChannel(blank);
      expect(created.success).toBe(true);
      expect(created.data?.name).toBe('');

      const updated = updateChannel(blank);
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
