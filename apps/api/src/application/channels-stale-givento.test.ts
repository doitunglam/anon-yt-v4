import type { FieldDefinition } from '@aio/contract';
import { describe, expect, it } from 'vitest';
import { mergeFieldDefinitions } from '../domain/custom-fields.js';
import { saveDefinitions, savePlan } from '../test/channel-saves.js';
import { createInMemoryChannels } from '../test/in-memory-channels.js';

/** The shared in-memory repository: the same required port and semantics as Postgres (REQ-channel-024). */
function createService() {
  return createInMemoryChannels();
}

describe('stale givenTo pruning when output types are removed', () => {
  it('[REQ-channel-020.S1] drops removed output type IDs from field definitions so saving that level succeeds', async () => {
    const { service } = createService();
    const ch = await service.createChannel({ name: 'Finance', niche: 'finance' });
    const shorts = ch.outputPlan.types.find((t) => t.kind === 'shorts');
    const script = ch.outputPlan.types.find((t) => t.kind === 'script');
    expect(shorts).toBeDefined();
    expect(script).toBeDefined();

    await saveDefinitions(service, {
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

    const afterRemoveOutput = await savePlan(service, {
      channelId: ch.id,
      types: ch.outputPlan.types.filter((t) => t.id !== shorts!.id),
    });

    const epField = afterRemoveOutput.fieldDefinitions.find((d) => d.key === 'clip-hook');
    expect(epField?.givenTo).toEqual([script!.id]);

    // Saving the episode level again (adding another field) must succeed without stale-ID errors
    const afterAddField = await saveDefinitions(service, {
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
