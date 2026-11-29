import {
  countSentences,
  LEAN_DESCRIPTION_ERROR,
  LEAN_DESCRIPTION_MAX_CHARS,
  LEAN_DESCRIPTION_MAX_SENTENCES,
  type FieldDefinition,
  type FieldLevel,
  type FieldValuesMap,
  type NicheId,
  type OutputPlan,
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
