import type {
  ChannelDetail,
  ChannelSummary,
  FieldDefinition,
  FieldValuesMap,
  ReviewMap,
  StepId,
} from '@aio/contract';
import { createMockApiClient, makeDefaultChannelDetail } from './mock-api';

/**
 * Stateful fake of the channels API for web scenario tests (docs/spec-standard.md §3: web tests
 * must not mock away the server's state transitions). It applies the same transitions as the
 * API: partial metadata updates, merged value patches, review-map recomputation, NOT_FOUND after
 * delete. Any call can be held pending and then released or rejected, so tests control the
 * interleaving.
 */

const STEPS: StepId[] = ['topic', 'investigation', 'script', 'material', 'assembly'];

export class FakeApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'FakeApiError';
  }
}

type Method =
  | 'list'
  | 'get'
  | 'create'
  | 'update'
  | 'delete'
  | 'updateOutputPlan'
  | 'setStepReview'
  | 'setFieldDefinitions'
  | 'getFieldValues'
  | 'setFieldValues';

interface Hold {
  /** Resolves when the held call has arrived at the server. */
  arrived: Promise<void>;
  /** Lets the call proceed (writes commit now; reads answer with what they read on arrival). */
  release: () => void;
  /** Answers the call with an error; a write commits nothing. */
  reject: (message: string, code?: string) => void;
}

interface PendingHold {
  arrive: () => void;
  outcome: Promise<{ ok: true } | { ok: false; message: string; code: string }>;
}

function deriveReviewMap(detail: ChannelDetail): ReviewMap {
  const steps = STEPS.map((step) => {
    const outputs = detail.outputPlan.types.filter((t) => t.step === step);
    const owner = outputs.filter((t) => t.approver === 'owner').length;
    return {
      step,
      mode: owner > 0 ? ('owner' as const) : ('auto' as const),
      outputCount: outputs.length,
      ownerApprovedCount: owner,
    };
  });
  return { steps, fullVibe: steps.every((s) => s.mode === 'auto') };
}

/** Plan equality (design.md → Definitions): salvage and every type attribute, in order. */
function samePlan(a: unknown, b: ChannelDetail['outputPlan']): boolean {
  const canonical = (plan: unknown) => {
    const p = plan as ChannelDetail['outputPlan'];
    return JSON.stringify({
      salvage: p.salvage,
      types: p.types.map((t) => ({
        id: t.id,
        name: t.name,
        kind: t.kind,
        step: t.step,
        brief: t.brief,
        checklist: t.checklist,
        partChecklist: t.partChecklist,
        approver: t.approver,
        settings: Object.fromEntries(
          Object.entries(t.settings ?? {}).sort(([x], [y]) => x.localeCompare(y)),
        ),
      })),
    });
  };
  return canonical(a) === canonical(b);
}

/** Level equality (design.md → Definitions): `givenTo` is a set. */
function sameLevel(a: FieldDefinition[], b: FieldDefinition[]): boolean {
  const canonical = (defs: FieldDefinition[]) =>
    JSON.stringify(
      defs.map((d) => [
        d.key,
        d.label,
        d.level,
        d.kind,
        d.filledBy,
        d.instruction,
        [...new Set(d.givenTo)].sort(),
        d.removed,
      ]),
    );
  return canonical(a) === canonical(b);
}

function slug(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'field';
  let key = base;
  let n = 2;
  while (taken.has(key)) key = `${base}-${n++}`;
  return key;
}

export function createFakeChannelServer(initial: ChannelDetail[] = [makeDefaultChannelDetail()]) {
  const channels = new Map<string, ChannelDetail>();
  const values = new Map<string, FieldValuesMap>();
  let clock = Date.parse('2026-11-29T10:00:00.000Z');
  let seq = 0;
  const holds = new Map<Method, PendingHold[]>();
  const createdByRequest = new Map<string, { id: string; payload: string }>();
  const failures = new Map<Method, Array<{ message: string; code: string }>>();
  /** Calls whose write commits but whose answer is lost (the client sees an error). */
  const lostResponses = new Map<Method, string[]>();

  for (const ch of initial) {
    const copy = structuredClone(ch);
    copy.reviewMap = deriveReviewMap(copy);
    channels.set(copy.id, copy);
    values.set(`${copy.id}:channel:${copy.id}`, structuredClone(copy.channelFieldValues));
  }

  const tick = () => new Date((clock += 1000)).toISOString();

  function require(channelId: string): ChannelDetail {
    const ch = channels.get(channelId);
    if (!ch) throw new FakeApiError('NOT_FOUND', `Channel not found: ${channelId}`);
    return ch;
  }

  function snapshot(channelId: string): ChannelDetail {
    const ch = structuredClone(require(channelId));
    ch.channelFieldValues = structuredClone(values.get(`${channelId}:channel:${channelId}`) ?? {});
    ch.reviewMap = deriveReviewMap(ch);
    return ch;
  }

  function summary(ch: ChannelDetail): ChannelSummary {
    const owner = ch.outputPlan.types.filter((t) => t.approver === 'owner').length;
    return {
      id: ch.id,
      name: ch.name,
      niche: ch.niche,
      description: ch.description,
      language: ch.language,
      outputCount: ch.outputPlan.types.length,
      planValid: ch.planValidation.valid,
      planRefusal: ch.planValidation.refusal,
      ownerGateCount: owner,
      fullVibe: deriveReviewMap(ch).fullVibe,
      fieldCount: ch.fieldDefinitions.filter((d) => !d.removed).length,
      activity: ch.activity,
      createdAt: ch.createdAt,
      updatedAt: ch.updatedAt,
    };
  }

  /** Runs `check` at arrival and `write` after any hold; failures/holds are consumed per call. */
  async function handle<T>(method: Method, check: () => unknown, write: () => T): Promise<T> {
    const hold = holds.get(method)?.shift();
    check();
    if (hold) {
      hold.arrive();
      const result = await hold.outcome;
      if (!result.ok) throw new FakeApiError(result.code, result.message);
    } else {
      await Promise.resolve();
    }
    const failure = failures.get(method)?.shift();
    if (failure) throw new FakeApiError(failure.code, failure.message);
    const result = write();
    const lost = lostResponses.get(method)?.shift();
    if (lost !== undefined) throw new FakeApiError('INTERNAL_SERVER_ERROR', lost);
    return result;
  }

  /** A read answers with what it read when it arrived, even if it is held. */
  function handleRead<T>(method: Method, read: () => T): Promise<T> {
    let value: T;
    return handle(
      method,
      () => {
        value = read();
      },
      () => value,
    );
  }

  const { client, spies } = createMockApiClient({
    channelsList: () => handleRead('list', () => Array.from(channels.values()).map(summary)),
    channelsGet: ({ channelId }) => handleRead('get', () => snapshot(channelId)),
    channelsCreate: (input) =>
      handle(
        'create',
        () => null,
        () => {
          const requestId = (input as { requestId?: string }).requestId;
          // The create payload (design.md → Definitions), compared on a repeat (REQ-channel-021).
          const payload = JSON.stringify({
            name: input.name.trim(),
            niche: input.niche,
            description: (input.description ?? '').trim(),
            language: (input.language ?? 'English').trim() || 'English',
          });
          const existing = requestId ? createdByRequest.get(requestId) : undefined;
          if (existing && channels.has(existing.id)) {
            if (existing.payload !== payload) {
              throw new FakeApiError(
                'CONFLICT',
                `Request ${requestId} already created a different channel`,
              );
            }
            return snapshot(existing.id);
          }
          const id = `ch_new_${++seq}`;
          if (requestId) createdByRequest.set(requestId, { id, payload });
          const now = tick();
          const ch = makeDefaultChannelDetail({
            id,
            name: input.name.trim(),
            niche: input.niche,
            description: (input.description ?? '').trim(),
            language: input.language ?? 'English',
            createdAt: now,
            updatedAt: now,
          });
          channels.set(id, ch);
          return snapshot(id);
        },
      ),
    channelsUpdate: (input) =>
      handle(
        'update',
        () => require(input.channelId),
        () => {
          const ch = require(input.channelId);
          if (input.name !== undefined) ch.name = input.name.trim();
          if (input.description !== undefined) ch.description = input.description.trim();
          if (input.language !== undefined) ch.language = input.language.trim();
          ch.updatedAt = tick();
          return snapshot(input.channelId);
        },
      ),
    channelsDelete: ({ channelId }) =>
      handle(
        'delete',
        () => require(channelId),
        () => {
          require(channelId);
          channels.delete(channelId);
          for (const key of Array.from(values.keys())) {
            if (key.startsWith(`${channelId}:`)) values.delete(key);
          }
          return { ok: true };
        },
      ),
    channelsUpdateOutputPlan: (input) =>
      handle(
        'updateOutputPlan',
        () => require(input.channelId),
        () => {
          const ch = require(input.channelId);
          // Compare-and-set on the plan the client read; basePlan is required (REQ-channel-022).
          const basePlan = (input as { basePlan?: unknown }).basePlan;
          if (basePlan === undefined) throw new FakeApiError('BAD_REQUEST', 'basePlan is required');
          if (!samePlan(basePlan, ch.outputPlan)) {
            throw new FakeApiError('CONFLICT', 'Output plan changed elsewhere');
          }
          ch.outputPlan = {
            types: input.types.map((t) => ({ ...t, id: t.id ?? `out_new_${++seq}` })),
            salvage: input.salvage ?? ch.outputPlan.salvage,
          };
          ch.updatedAt = tick();
          return snapshot(input.channelId);
        },
      ),
    channelsSetStepReview: (input) =>
      handle(
        'setStepReview',
        () => require(input.channelId),
        () => {
          const ch = require(input.channelId);
          const approver = input.mode === 'owner' ? 'owner' : 'agent';
          ch.outputPlan.types = ch.outputPlan.types.map((t) =>
            t.step === input.step ? { ...t, approver } : t,
          );
          ch.updatedAt = tick();
          return snapshot(input.channelId);
        },
      ),
    channelsSetFieldDefinitions: (input) =>
      handle(
        'setFieldDefinitions',
        () => require(input.channelId),
        () => {
          const ch = require(input.channelId);
          // Compare-and-set on the level the client read (REQ-channel-023); baseDefinitions is required.
          const baseDefinitions = (input as { baseDefinitions?: FieldDefinition[] })
            .baseDefinitions;
          if (baseDefinitions === undefined) {
            throw new FakeApiError('BAD_REQUEST', 'baseDefinitions is required');
          }
          if (
            !sameLevel(
              baseDefinitions,
              ch.fieldDefinitions.filter((d) => d.level === input.level),
            )
          ) {
            throw new FakeApiError('CONFLICT', 'Field definitions changed elsewhere');
          }
          const others = ch.fieldDefinitions.filter((d) => d.level !== input.level);
          const existing = ch.fieldDefinitions.filter((d) => d.level === input.level);
          const taken = new Set(ch.fieldDefinitions.map((d) => d.key));
          const next: FieldDefinition[] = input.definitions.map((d) => {
            const key =
              d.key && (existing.some((e) => e.key === d.key) || !taken.has(d.key))
                ? d.key
                : slug(d.label, taken);
            taken.add(key);
            return {
              key,
              label: d.label.trim(),
              level: input.level,
              kind: d.kind,
              filledBy: d.filledBy,
              instruction: d.instruction,
              givenTo: [...d.givenTo],
              removed: false,
            };
          });
          for (const e of existing) {
            if (!next.some((n) => n.key === e.key)) next.push({ ...e, removed: true });
          }
          ch.fieldDefinitions = [...others, ...next];
          ch.updatedAt = tick();
          return snapshot(input.channelId);
        },
      ),
    channelsGetFieldValues: (input) =>
      handleRead('getFieldValues', () => {
        require(input.channelId);
        return {
          ...input,
          values: structuredClone(
            values.get(`${input.channelId}:${input.level}:${input.entityId}`) ?? {},
          ),
        };
      }),
    channelsSetFieldValues: (input) =>
      handle(
        'setFieldValues',
        () => require(input.channelId),
        () => {
          require(input.channelId);
          const key = `${input.channelId}:${input.level}:${input.entityId}`;
          const merged: FieldValuesMap = { ...(values.get(key) ?? {}) };
          for (const [k, v] of Object.entries(input.values)) {
            if (v === null) delete merged[k];
            else merged[k] = v;
          }
          values.set(key, merged);
          return { ...input, values: structuredClone(merged) };
        },
      ),
  });

  return {
    client,
    spies,
    /** Holds the next call of `method` at the server until released or rejected. */
    hold(method: Method): Hold {
      let arrive!: () => void;
      let settle!: (r: { ok: true } | { ok: false; message: string; code: string }) => void;
      const arrived = new Promise<void>((r) => (arrive = r));
      const outcome = new Promise<{ ok: true } | { ok: false; message: string; code: string }>(
        (r) => (settle = r),
      );
      const queue = holds.get(method) ?? [];
      queue.push({ arrive, outcome });
      holds.set(method, queue);
      return {
        arrived,
        release: () => settle({ ok: true }),
        reject: (message, code = 'BAD_REQUEST') => settle({ ok: false, message, code }),
      };
    },
    /** The next call of `method` fails with `message` and commits nothing. */
    failNext(method: Method, message: string, code = 'INTERNAL_SERVER_ERROR') {
      const queue = failures.get(method) ?? [];
      queue.push({ message, code });
      failures.set(method, queue);
    },
    /** The next call of `method` commits, but its answer is lost: the client gets `message`. */
    loseNextResponse(method: Method, message: string) {
      const queue = lostResponses.get(method) ?? [];
      queue.push(message);
      lostResponses.set(method, queue);
    },
    /** Another tab changes the channel directly. */
    changeElsewhere(channelId: string, change: (ch: ChannelDetail) => void) {
      change(require(channelId));
      require(channelId).updatedAt = tick();
    },
    setValuesElsewhere(channelId: string, patch: FieldValuesMap) {
      const key = `${channelId}:channel:${channelId}`;
      values.set(key, { ...(values.get(key) ?? {}), ...patch });
    },
    deleteElsewhere(channelId: string) {
      channels.delete(channelId);
      for (const key of Array.from(values.keys())) {
        if (key.startsWith(`${channelId}:`)) values.delete(key);
      }
    },
    current(channelId: string): ChannelDetail | undefined {
      return channels.has(channelId) ? snapshot(channelId) : undefined;
    },
    values(channelId: string): FieldValuesMap {
      return structuredClone(values.get(`${channelId}:channel:${channelId}`) ?? {});
    },
  };
}

export type FakeChannelServer = ReturnType<typeof createFakeChannelServer>;
