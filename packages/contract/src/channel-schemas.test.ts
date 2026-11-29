import { describe, expect, it } from 'vitest';
import { countSentences, LeanDescriptionSchema } from './channel-schemas.js';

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
