import { describe, expect, it } from 'vitest';
import { SetFieldDefinitionsInputSchema, UpdateOutputPlanInputSchema } from './index.js';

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
