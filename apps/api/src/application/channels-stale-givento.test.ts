import type { FieldDefinition, FieldLevel, FieldValuesMap } from '@aio/contract';
import { describe, expect, it, vi } from 'vitest';
import type { Channel } from '../domain/channel.js';
import { mergeFieldDefinitions } from '../domain/custom-fields.js';
import type { ChannelRepository, Clock, EntityIdGenerator } from '../domain/ports.js';
import { ChannelsService } from './channels.service.js';

function createService() {
  const channels = new Map<string, Channel>();
  const fieldValues = new Map<string, FieldValuesMap>();
  const fvKey = (channelId: string, level: FieldLevel, entityId: string) =>
    `${channelId}:${level}:${entityId}`;

  const channelRepository: ChannelRepository = {
    create: vi.fn(async (channel) => {
      channels.set(channel.id, structuredClone(channel));
    }),
    findById: vi.fn(async (channelId) => {
      const ch = channels.get(channelId);
      return ch ? structuredClone(ch) : null;
    }),
    listAll: vi.fn(async () => Array.from(channels.values()).map((ch) => structuredClone(ch))),
    update: vi.fn(async (channel) => {
      channels.set(channel.id, structuredClone(channel));
    }),
    delete: vi.fn(async (channelId) => channels.delete(channelId)),
    getFieldValues: vi.fn(async (channelId, level, entityId) => {
      return structuredClone(fieldValues.get(fvKey(channelId, level, entityId)) ?? {});
    }),
    setFieldValues: vi.fn(async (channelId, level, entityId, values) => {
      fieldValues.set(fvKey(channelId, level, entityId), structuredClone(values));
    }),
  };

  let idSeq = 0;
  const idGenerator: EntityIdGenerator = {
    nextId: vi.fn(() => `id_${++idSeq}`),
  };
  const clock: Clock = {
    now: vi.fn(() => new Date('2026-11-29T12:00:00.000Z')),
  };

  return {
    service: new ChannelsService({ channelRepository, idGenerator, clock }),
  };
}

describe('stale givenTo pruning when output types are removed', () => {
  it('[REQ-channel-020.S1] drops removed output type IDs from field definitions so saving that level succeeds', async () => {
    const { service } = createService();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });
    const shorts = ch.outputPlan.types.find((t) => t.kind === 'shorts');
    const script = ch.outputPlan.types.find((t) => t.kind === 'script');
    expect(shorts).toBeDefined();
    expect(script).toBeDefined();

    await service.setFieldDefinitions({
      channelId: ch.id,
      level: 'episode',
      definitions: [
        {
          label: 'Clip Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [shorts!.id, script!.id],
        },
      ],
    });

    const afterRemoveOutput = await service.updateOutputPlan({
      channelId: ch.id,
      types: ch.outputPlan.types.filter((t) => t.id !== shorts!.id),
    });

    const epField = afterRemoveOutput.fieldDefinitions.find((d) => d.key === 'clip-hook');
    expect(epField?.givenTo).toEqual([script!.id]);

    // Saving the episode level again (adding another field) must succeed without stale-ID errors
    const afterAddField = await service.setFieldDefinitions({
      channelId: ch.id,
      level: 'episode',
      definitions: [
        {
          key: epField!.key,
          label: epField!.label,
          kind: epField!.kind,
          filledBy: epField!.filledBy,
          instruction: epField!.instruction,
          givenTo: epField!.givenTo,
        },
        {
          label: 'Key Stat',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
    });
    expect(
      afterAddField.fieldDefinitions.filter((d) => d.level === 'episode' && !d.removed),
    ).toHaveLength(2);
  });

  it('[REQ-channel-020.S2] strips pre-existing stale givenTo IDs in mergeFieldDefinitions instead of blocking', () => {
    const existing: FieldDefinition[] = [
      {
        key: 'clip-hook',
        label: 'Clip Hook',
        level: 'episode',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: ['deleted_out', 'out_script'],
        removed: false,
      },
    ];

    const merged = mergeFieldDefinitions(
      existing,
      'episode',
      [
        {
          key: 'clip-hook',
          label: 'Clip Hook Updated',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: ['deleted_out', 'out_script'],
        },
      ],
      new Set(['out_script']),
    );

    expect(merged[0]?.givenTo).toEqual(['out_script']);
    expect(merged[0]?.label).toBe('Clip Hook Updated');
  });
});
