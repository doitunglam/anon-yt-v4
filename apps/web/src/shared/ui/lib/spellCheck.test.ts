import { describe, expect, it } from 'vitest';
import { isProseFieldKey } from './spellCheck';

describe('isProseFieldKey', () => {
  it('returns false for non-prose field keys', () => {
    expect(isProseFieldKey('key_tickers')).toBe(false);
    expect(isProseFieldKey('primary_sources')).toBe(false);
    expect(isProseFieldKey('key_numbers')).toBe(false);
    expect(isProseFieldKey('channel_url')).toBe(false);
    expect(isProseFieldKey('video_id')).toBe(false);
    expect(isProseFieldKey('cut_ref')).toBe(false);
  });

  it('returns true for prose field keys', () => {
    expect(isProseFieldKey('hook_angle')).toBe(true);
    expect(isProseFieldKey('core_thesis')).toBe(true);
    expect(isProseFieldKey('target_audience')).toBe(true);
    expect(isProseFieldKey('house_tone')).toBe(true);
    expect(isProseFieldKey('episode_angle')).toBe(true);
  });
});
