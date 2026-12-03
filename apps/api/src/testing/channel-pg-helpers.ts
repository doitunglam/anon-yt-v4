import { randomUUID } from 'node:crypto';
import type { ChannelDetail, FieldDefinition, FieldDefinitionInput } from '@aio/contract';
import { ChannelsService } from '../application/channels.service.js';
import { DrizzleChannelRepository } from '../infrastructure/db/drizzle-channel.repository.js';
import { createTestDatabase, type TestDatabase } from './pg-test-db.js';

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

export function outcome<T>(promise: Promise<T>): Promise<Outcome<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

export function errorOf<T>(result: Outcome<T>): unknown {
  if (result.ok) throw new Error('expected the write to fail, but it succeeded');
  return result.error;
}

export function valueOf<T>(result: Outcome<T>): T {
  if (!result.ok) throw result.error;
  return result.value;
}

export function field(
  label: string,
  extra: Partial<FieldDefinitionInput> = {},
): FieldDefinitionInput {
  return { label, kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], ...extra };
}

export function asInput(
  d: FieldDefinition,
  extra: Partial<FieldDefinitionInput> = {},
): FieldDefinitionInput {
  return {
    key: d.key,
    label: d.label,
    kind: d.kind,
    filledBy: d.filledBy,
    instruction: d.instruction,
    givenTo: [...d.givenTo],
    ...extra,
  };
}

export function levelOf(d: ChannelDetail, level: string): FieldDefinition[] {
  return d.fieldDefinitions.filter((x) => x.level === level);
}

export interface ChannelsPgContext {
  t: TestDatabase;
  serviceA: ChannelsService;
  serviceB: ChannelsService;
  repoB: DrizzleChannelRepository;
  interleave: <A, B>(
    a: () => Promise<A>,
    b: () => Promise<B>,
    between?: () => Promise<void>,
  ) => Promise<{ a: Outcome<A>; b: Outcome<B> }>;
  rowCount: (sql: string, params: unknown[]) => Promise<number>;
  get: (channelId: string) => Promise<ChannelDetail>;
  finance: (name?: string) => Promise<ChannelDetail>;
  close: () => Promise<void>;
}

/** Creates a throwaway Postgres DB wired with gated (`serviceA`) and plain (`serviceB`) services. */
export async function createChannelsPgContext(): Promise<ChannelsPgContext> {
  const t = await createTestDatabase();
  const deps = {
    idGenerator: { nextId: () => randomUUID() },
    clock: { now: () => new Date() },
  };
  const serviceA = new ChannelsService({
    ...deps,
    channelRepository: new DrizzleChannelRepository(t.gatedDb),
  });
  const repoB = new DrizzleChannelRepository(t.db);
  const serviceB = new ChannelsService({ ...deps, channelRepository: repoB });

  return {
    t,
    serviceA,
    serviceB,
    repoB,
    async interleave(a, b, between) {
      const { reached, release } = t.gate.arm();
      const aResult = outcome(a());
      await Promise.race([reached, aResult]);
      const bPromise = b();
      const bResult = outcome(bPromise);
      await t.settledOrBlocked(bPromise);
      if (between) await between();
      release();
      const resultA = await aResult;
      t.gate.disarm();
      return { a: resultA, b: await bResult };
    },
    async rowCount(sql, params) {
      const res = await t.pool.query(sql, params);
      return Number((res.rows[0] as { n: string | number }).n);
    },
    get: (channelId) => serviceB.getChannel({ channelId }),
    finance: (name = 'Anon Analyst') => serviceB.createChannel({ name, niche: 'finance' }),
    close: () => t.close(),
  };
}
