import { describe, expect, it } from 'vitest';
import { slugFieldKey } from './slug-field-key.js';

describe('slugFieldKey', () => {
  it('[REQ-channel-009.S1] normalizes accented labels and decomposed characters', () => {
    expect(slugFieldKey('Crème Brûlée', [])).toBe('creme-brulee');
    expect(slugFieldKey('Cafe\u0301', [])).toBe('cafe');
    expect(slugFieldKey('!!!', [])).toBe('field');
  });

  it('[REQ-channel-009.S1] chooses the first available suffix across existing keys', () => {
    expect(slugFieldKey('Crème', ['creme', 'creme-2', 'creme-4'])).toBe('creme-3');
    expect(slugFieldKey('!!!', ['field', 'field-2'])).toBe('field-3');
  });
});
