import { isDeepStrictEqual } from 'node:util';
import {
  countSentences,
  LEAN_DESCRIPTION_ERROR,
  LEAN_DESCRIPTION_MAX_CHARS,
  LEAN_DESCRIPTION_MAX_SENTENCES,
  type Approver,
  type CreateChannelInput,
  type FieldDefinition,
  type FieldLevel,
  type FieldValuesMap,
  type NicheId,
  type OutputPlan,
  type OutputType,
  type StepId,
} from '@aio/contract';

export interface Channel {
  id: string;
  name: string;
  niche: NicheId;
  description: string;
  language: string;
  outputPlan: OutputPlan;
  fieldDefinitions: FieldDefinition[];
  /** Idempotency key of the create request that made this channel (REQ-channel-021). */
  createRequestId?: string;
  /** The create payload stored with createRequestId; never changed by later writes (REQ-channel-021 M2). */
  createPayload?: CreateChannelInput;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomFieldValuesRecord {
  id: string;
  channelId: string;
  entityLevel: FieldLevel;
  entityId: string;
  values: FieldValuesMap;
  createdAt: Date;
  updatedAt: Date;
}

export class ChannelNotFoundError extends Error {
  constructor(channelId: string) {
    super(`Channel not found: ${channelId}`);
    this.name = 'ChannelNotFoundError';
  }
}

/**
 * A compare-and-set write found the stored row different from what it read (another write
 * committed in between) or gone. The service re-reads and re-applies its change.
 */
export class ChannelChangedError extends Error {
  constructor(channelId: string) {
    super(`Channel ${channelId} changed while saving; try again`);
    this.name = 'ChannelChangedError';
  }
}

/** The create's requestId already made a channel; `existing` is that channel. */
export class CreateRequestTakenError extends Error {
  constructor(
    readonly requestId: string,
    readonly existing: Channel,
  ) {
    super(`Request ${requestId} already created channel ${existing.id}`);
    this.name = 'CreateRequestTakenError';
  }
}

/** The same requestId was sent with a different payload (REQ-channel-021 M3). */
export class ChannelRequestConflictError extends Error {
  constructor(requestId: string) {
    super(`Request ${requestId} already created a different channel`);
    this.name = 'ChannelRequestConflictError';
  }
}

/** The output plan changed elsewhere since the client read it (REQ-channel-022). */
export class OutputPlanChangedError extends Error {
  constructor(_channelId: string) {
    super(`Output plan changed elsewhere`);
    this.name = 'OutputPlanChangedError';
  }
}

/** The field definitions of a level changed elsewhere since the client read them (REQ-channel-023). */
export class FieldDefinitionsChangedError extends Error {
  constructor(_channelId: string) {
    super(`Field definitions changed elsewhere`);
    this.name = 'FieldDefinitionsChangedError';
  }
}

export class InvalidChannelInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidChannelInputError';
  }
}

export class InvalidFieldDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFieldDefinitionError';
  }
}

export class FieldOwnerOnlyError extends Error {
  readonly code = 'FIELD_OWNER_ONLY';

  constructor(readonly keys: string[]) {
    super(`Owner-only fields: ${keys.join(', ')}`);
    this.name = 'FieldOwnerOnlyError';
  }
}

export class InvalidFieldValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFieldValueError';
  }
}

export function validateLeanDescription(description: string): string {
  const trimmed = description.trim();
  if (
    trimmed.length > LEAN_DESCRIPTION_MAX_CHARS ||
    countSentences(trimmed) > LEAN_DESCRIPTION_MAX_SENTENCES
  ) {
    throw new InvalidChannelInputError(LEAN_DESCRIPTION_ERROR);
  }
  return trimmed;
}

/**
 * Compare-and-set _Plan equality_ (design.md → Definitions): salvage, type order, and every
 * output type's fields match; object key order in `settings` carries no meaning, arrays keep
 * their order.
 */
export function outputPlanEquals(stored: OutputPlan, base: OutputPlan): boolean {
  if (stored.salvage !== base.salvage || stored.types.length !== base.types.length) {
    return false;
  }
  for (let i = 0; i < stored.types.length; i += 1) {
    const a = stored.types[i]!;
    const b = base.types[i]!;
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.kind !== b.kind ||
      a.step !== b.step ||
      a.brief !== b.brief ||
      !isDeepStrictEqual(a.checklist, b.checklist) ||
      !isDeepStrictEqual(a.partChecklist, b.partChecklist) ||
      a.approver !== b.approver ||
      !isDeepStrictEqual(a.settings ?? {}, b.settings ?? {})
    ) {
      return false;
    }
  }
  return true;
}

/** Sets the `approver` of every output type in `step` according to the step review mode. */
export function applyStepReview(
  types: readonly OutputType[],
  step: StepId,
  mode: 'owner' | 'auto',
): OutputType[] {
  const approver: Approver = mode === 'owner' ? 'owner' : 'agent';
  return types.map((t) => (t.step === step ? { ...t, approver } : t));
}
