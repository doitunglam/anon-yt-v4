import type { FieldDefinitionInput } from '@aio/contract';
import { describe, expect, it } from 'vitest';
import type { ChannelRepository } from '../domain/ports.js';
import { saveDefinitions } from '../test/channel-saves.js';
import { createInMemoryChannels } from '../test/in-memory-channels.js';

// Round 4 (REQ-channel-025): the service hands the repository only the caller's intent and
// makes no repository read before its one write call (design.md → Concurrency rule 5). The races
// this prevents run on Postgres in infrastructure/db/channels.round4.pg.test.ts.

const READS = ['findById', 'listAll', 'getFieldValues'] as const;
const WRITES = [
  'update',
  'updateOutputPlan',
  'setStepReview',
  'updateFieldDefinitions',
  'setFieldValues',
] as const;

type Call = { method: string; args: unknown[] };

/** Records every repository call, in order, without changing what it does. */
function record(repo: ChannelRepository): { calls: Call[]; reset: () => void } {
  const calls: Call[] = [];
  const target = repo as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const method of [...READS, ...WRITES, 'create', 'delete']) {
    const original = target[method]!.bind(repo);
    target[method] = (...args: unknown[]) => {
      calls.push({ method, args: structuredClone(args) });
      return original(...args);
    };
  }
  return { calls, reset: () => calls.splice(0, calls.length) };
}

/** The calls made before the first repository write call, and that write call. */
function beforeWrite(calls: Call[]): { reads: string[]; write: Call | undefined } {
  const index = calls.findIndex((c) => (WRITES as readonly string[]).includes(c.method));
  return {
    reads: calls.slice(0, index === -1 ? calls.length : index).map((c) => c.method),
    write: index === -1 ? undefined : calls[index],
  };
}

function field(label: string, extra: Partial<FieldDefinitionInput> = {}): FieldDefinitionInput {
  return { label, kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], ...extra };
}

describe('REQ-channel-025 every owner write hands the repository only its intent', () => {
  it('[REQ-channel-025.S16] every owner write hands the repository only its intent', async () => {
    const { service, channelRepository, fieldValues } = createInMemoryChannels();
    const channel = await service.createChannel({ name: 'Anon Analyst', niche: 'finance' });
    const withHook = await saveDefinitions(service, {
      channelId: channel.id,
      level: 'episode',
      definitions: [field('Hook')],
    });
    const e0 = withHook.fieldDefinitions.filter((d) => d.level === 'episode');
    const plan = withHook.outputPlan;
    const { calls, reset } = record(channelRepository);
    const failures: string[] = [];
    const noReadBefore = (name: string) => {
      const { reads, write } = beforeWrite(calls);
      if (!write) failures.push(`${name}: no repository write call`);
      if (reads.length > 0) failures.push(`${name}: read before its write: ${reads.join(', ')}`);
      return write;
    };

    // updateChannel → update(patch): exactly the given fields, nothing read before.
    reset();
    await service.updateChannel({ channelId: channel.id, name: 'Renamed' });
    const update = noReadBefore('updateChannel');
    expect(update?.method).toBe('update');
    expect(update?.args).toEqual([
      { id: channel.id, name: 'Renamed', updatedAt: expect.any(Date) },
    ]);

    // updateOutputPlan without salvage → the types, no salvage default from an early read.
    reset();
    await service.updateOutputPlan({ channelId: channel.id, types: plan.types, basePlan: plan });
    const planWrite = noReadBefore('updateOutputPlan');
    expect(planWrite?.method).toBe('updateOutputPlan');
    const intent = planWrite?.args[1] as { types: unknown[]; salvage?: unknown };
    expect(intent.types).toEqual(plan.types);
    expect(intent.salvage).toBeUndefined();
    expect(planWrite?.args[2]).toEqual(plan);

    // setStepReview → setStepReview(step, mode).
    reset();
    await service.setStepReview({ channelId: channel.id, step: 'script', mode: 'auto' });
    expect(noReadBefore('setStepReview')?.method).toBe('setStepReview');

    // setFieldDefinitions → the request's definitions as sent, not a list merged from a read.
    reset();
    const hook = e0.find((d) => d.key === 'hook')!;
    const relabel: FieldDefinitionInput[] = [
      {
        key: hook.key,
        label: 'Opening Hook',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
      },
    ];
    await service.setFieldDefinitions({
      channelId: channel.id,
      level: 'episode',
      definitions: relabel,
      baseDefinitions: e0,
    });
    const defsWrite = noReadBefore('setFieldDefinitions');
    expect(defsWrite?.method).toBe('updateFieldDefinitions');
    expect(defsWrite?.args[2]).toEqual(relabel);
    expect(defsWrite?.args[3]).toEqual(e0);

    // setFieldValues → the patch, validated under the lock, nothing read before.
    reset();
    await service.setFieldValues({
      channelId: channel.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { hook: 'h' },
    });
    const valuesWrite = noReadBefore('setFieldValues');
    expect(valuesWrite?.method).toBe('setFieldValues');
    expect(valuesWrite?.args[3]).toEqual({ hook: 'h' });

    // N1: no write decided from a read taken before its lock.
    expect(failures).toEqual([]);

    // The stored result: salvage from the locked row, the relabel, the value.
    const stored = await service.getChannel({ channelId: channel.id });
    expect(stored.name).toBe('Renamed');
    expect(stored.outputPlan.salvage).toBe('ai');
    expect(stored.fieldDefinitions.filter((d) => d.level === 'episode' && !d.removed)).toEqual([
      expect.objectContaining({ key: 'hook', label: 'Opening Hook', removed: false }),
    ]);
    expect(fieldValues.get(`${channel.id}:episode:ep_1`)).toEqual({ hook: 'h' });
  });
});
