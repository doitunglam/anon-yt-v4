import type { FieldDefinition } from '@aio/contract';
import { describe, expect, it } from 'vitest';
import { InvalidFieldDefinitionError, InvalidFieldValueError } from './channel.js';
import {
  formatChannelBrief,
  mergeFieldDefinitions,
  mergeFieldValues,
  projectGivenCustomFields,
  slugFieldKey,
} from './custom-fields.js';

describe('custom-fields domain logic', () => {
  it('[REQ-channel-009] slugs labels to unique lower-kebab keys with fallback and numeric suffix', () => {
    expect(slugFieldKey('Target Audience', [])).toBe('target-audience');
    expect(slugFieldKey('Target Audience', ['target-audience'])).toBe('target-audience-2');
    expect(slugFieldKey('Target Audience', ['target-audience', 'target-audience-2'])).toBe(
      'target-audience-3',
    );
    expect(slugFieldKey('!!!', [])).toBe('field');
  });

  it('[REQ-channel-009] rejects AI-filled definitions at channel level and unknown givenTo IDs', () => {
    const validOutputs = new Set(['out_script']);

    expect(() =>
      mergeFieldDefinitions(
        [],
        'channel',
        [
          {
            label: 'Auto Note',
            kind: 'text',
            filledBy: 'ai',
            instruction: '',
            givenTo: [],
          },
        ],
        validOutputs,
      ),
    ).toThrow(InvalidFieldDefinitionError);

    expect(() =>
      mergeFieldDefinitions(
        [],
        'channel',
        [
          {
            label: 'Auto Note',
            kind: 'text',
            filledBy: 'ai',
            instruction: '',
            givenTo: [],
          },
        ],
        validOutputs,
      ),
    ).toThrow('Channel fields are filled by you');

    expect(() =>
      mergeFieldDefinitions(
        [],
        'episode',
        [
          {
            label: 'Hook',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: ['nonexistent-output-id'],
          },
        ],
        validOutputs,
      ),
    ).toThrow('No output nonexistent-output-id');
  });

  it('[REQ-channel-010] soft-removes omitted definitions and restores re-supplied keys with updated label', () => {
    const validOutputs = new Set(['out_script']);

    const initial = mergeFieldDefinitions(
      [],
      'channel',
      [
        {
          label: 'Tagline',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
      validOutputs,
    );
    expect(initial).toHaveLength(1);
    expect(initial[0]?.key).toBe('tagline');
    expect(initial[0]?.removed).toBe(false);

    const afterRemove = mergeFieldDefinitions(initial, 'channel', [], validOutputs);
    expect(afterRemove).toHaveLength(1);
    expect(afterRemove[0]?.key).toBe('tagline');
    expect(afterRemove[0]?.removed).toBe(true);

    const afterRestore = mergeFieldDefinitions(
      afterRemove,
      'channel',
      [
        {
          key: 'tagline',
          label: 'Channel Tagline',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
      validOutputs,
    );
    expect(afterRestore).toHaveLength(1);
    expect(afterRestore[0]?.key).toBe('tagline');
    expect(afterRestore[0]?.label).toBe('Channel Tagline');
    expect(afterRestore[0]?.removed).toBe(false);
  });

  it('[REQ-channel-011] merges, clears, and validates custom field values against active definitions', () => {
    const defs: FieldDefinition[] = [
      {
        key: 'voice-tone',
        label: 'Voice Tone',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: false,
      },
      {
        key: 'key-tickers',
        label: 'Key Tickers',
        level: 'episode',
        kind: 'lines',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: false,
      },
      {
        key: 'old-field',
        label: 'Old Field',
        level: 'episode',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: true,
      },
    ];

    const updated = mergeFieldValues(defs, 'episode', {}, { 'key-tickers': ['NVDA', 'MSFT'] });
    expect(updated).toEqual({ 'key-tickers': ['NVDA', 'MSFT'] });

    const cleared = mergeFieldValues(defs, 'episode', updated, { 'key-tickers': null });
    expect(cleared).toEqual({});

    expect(() => mergeFieldValues(defs, 'episode', {}, { 'key-tickers': 'NVDA' })).toThrow(
      InvalidFieldValueError,
    );
    expect(() => mergeFieldValues(defs, 'episode', {}, { 'key-tickers': 'NVDA' })).toThrow(
      'Key Tickers takes lines',
    );

    expect(() => mergeFieldValues(defs, 'channel', {}, { 'voice-tone': ['dry'] })).toThrow(
      'Voice Tone takes text',
    );

    expect(() => mergeFieldValues(defs, 'episode', {}, { 'unknown-key': 'x' })).toThrow(
      'No field unknown-key',
    );

    expect(() => mergeFieldValues(defs, 'episode', {}, { 'old-field': 'x' })).toThrow(
      'No field old-field',
    );
  });

  it('[REQ-channel-012.S1] projects lean channel brief and active output-scoped custom field values', () => {
    const brief = formatChannelBrief({
      name: 'Anon Analyst',
      niche: 'finance',
      language: 'English',
      description: '',
    });
    expect(brief).toEqual({
      name: 'Anon Analyst',
      niche: 'finance',
      language: 'English',
    });
    expect('description' in brief).toBe(false);

    const defs: FieldDefinition[] = [
      {
        key: 'audience',
        label: 'Audience',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: false,
      },
      {
        key: 'hook-rule',
        label: 'Hook Rule',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: ['out_script'],
        removed: false,
      },
      {
        key: 'old-note',
        label: 'Old Note',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: true,
      },
    ];
    const values = {
      audience: 'Retail investors',
      'hook-rule': 'Open with a number',
      'old-note': 'Legacy',
    };

    expect(projectGivenCustomFields(defs, 'channel', values, ['out_script'])).toEqual({
      Audience: 'Retail investors',
      'Hook Rule': 'Open with a number',
    });
    expect(projectGivenCustomFields(defs, 'channel', values, ['out_thumb'])).toEqual({
      Audience: 'Retail investors',
    });
    expect(projectGivenCustomFields(defs, 'channel', {}, ['out_thumb'])).toBeUndefined();
  });
});
