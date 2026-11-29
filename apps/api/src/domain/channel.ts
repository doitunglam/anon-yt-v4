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
