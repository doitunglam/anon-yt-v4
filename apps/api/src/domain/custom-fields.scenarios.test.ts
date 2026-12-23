import type { FieldDefinition, FieldLevel } from '@aio/contract';
import { describe, expect, it } from 'vitest';
import { mergeFieldValues } from './custom-fields.js';
import { FieldOwnerOnlyError } from './channel.js';
import { saveDefinitions } from '../testing/channel-saves.js';
import { createInMemoryChannels } from '../testing/in-memory-channels.js';

const definition = (level: FieldLevel, filledBy: 'owner' | 'ai'): FieldDefinition => ({
  key: 'note',
  label: 'Note',
  level,
  kind: 'text',
  filledBy,
  instruction: '',
  givenTo: [],
  removed: false,
});

describe('field ownership domain gate', () => {
  for (const level of ['channel', 'series'] as const) {
    for (const actor of ['owner', 'agent'] as const) {
      for (const filledBy of ['owner', 'ai'] as const) {
        for (const value of ['new', null] as const) {
          it(`[REQ-series-002.S3] [REQ-channel-011.S6] ${level} ${actor} ${filledBy} ${String(value)}`, () => {
            const call = () =>
              mergeFieldValues(
                [definition(level, filledBy)],
                level,
                { note: 'old' },
                { note: value },
                { actor },
              );
            if (actor === 'agent' && filledBy === 'owner') {
              expect(call).toThrow(FieldOwnerOnlyError);
              expect(call).toThrow(
                expect.objectContaining({
                  name: 'FieldOwnerOnlyError',
                  code: 'FIELD_OWNER_ONLY',
                  keys: ['note'],
                }),
              );
            } else {
              expect(call()).toEqual(value === null ? {} : { note: 'new' });
            }
          });
        }
      }
    }
  }
});

describe('field ownership service', () => {
  it('[REQ-series-002.S3] preserves the owner ai value until the agent overwrites it', async () => {
    const { service } = createInMemoryChannels();
    const channel = await service.createChannel({ name: 'AI note', niche: 'custom' });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'series',
      definitions: [
        { label: 'AI note', kind: 'text', filledBy: 'ai', instruction: '', givenTo: [] },
      ],
    });
    const input = { channelId: channel.id, level: 'series' as const, entityId: 'series-1' };
    await service.setFieldValues(
      { ...input, values: { 'ai-note': 'owner draft' } },
      { actor: 'owner' },
    );
    expect((await service.getFieldValues(input)).values).toEqual({ 'ai-note': 'owner draft' });
    expect(
      (
        await service.setFieldValues(
          { ...input, values: { 'ai-note': 'agent rewrite' } },
          { actor: 'agent' },
        )
      ).values,
    ).toEqual({ 'ai-note': 'agent rewrite' });
  });
  it('[REQ-series-002.S3] [REQ-series-ui-004.S5] rejects an agent mixed patch without changing either value', async () => {
    const { service } = createInMemoryChannels();
    const channel = await service.createChannel({ name: 'Ownership', niche: 'custom' });
    await saveDefinitions(service, {
      channelId: channel.id,
      level: 'series',
      definitions: [
        { label: 'AI note', kind: 'text', filledBy: 'ai', instruction: '', givenTo: [] },
        { label: 'Owner note', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
    });
    const input = { channelId: channel.id, level: 'series' as const, entityId: 'series-1' };
    await service.setFieldValues(
      { ...input, values: { 'ai-note': 'owner draft', 'owner-note': 'private' } },
      { actor: 'owner' },
    );
    await expect(
      service.setFieldValues(
        { ...input, values: { 'ai-note': 'agent rewrite', 'owner-note': null } },
        { actor: 'agent' },
      ),
    ).rejects.toMatchObject({
      name: 'FieldOwnerOnlyError',
      code: 'FIELD_OWNER_ONLY',
      keys: ['owner-note'],
    });
    expect((await service.getFieldValues(input)).values).toEqual({
      'ai-note': 'owner draft',
      'owner-note': 'private',
    });
    expect(
      (
        await service.setFieldValues(
          { ...input, values: { 'ai-note': 'agent rewrite' } },
          { actor: 'agent' },
        )
      ).values,
    ).toEqual({ 'ai-note': 'agent rewrite', 'owner-note': 'private' });
  });
});
