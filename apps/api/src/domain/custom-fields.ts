import type {
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  FieldValue,
  FieldValuePatch,
  FieldValuesMap,
} from '@aio/contract';
import type { Channel } from './channel.js';

export function slugFieldKey(_label: string, _takenKeys: Iterable<string>): string {
  throw new Error('NotImplemented');
}

export function mergeFieldDefinitions(
  _existingAll: readonly FieldDefinition[],
  _level: FieldLevel,
  _incoming: readonly FieldDefinitionInput[],
  _validOutputTypeIds: ReadonlySet<string>,
): FieldDefinition[] {
  throw new Error('NotImplemented');
}

export function mergeFieldValues(
  _definitions: readonly FieldDefinition[],
  _level: FieldLevel,
  _existingValues: FieldValuesMap,
  _patch: FieldValuePatch,
): FieldValuesMap {
  throw new Error('NotImplemented');
}

export function formatChannelBrief(
  _channel: Pick<Channel, 'name' | 'niche' | 'language' | 'description'>,
): Record<string, string> {
  throw new Error('NotImplemented');
}

export function projectGivenCustomFields(
  _definitions: readonly FieldDefinition[],
  _level: FieldLevel,
  _values: FieldValuesMap,
  _outputTypeIds: readonly string[],
): Record<string, FieldValue> | undefined {
  throw new Error('NotImplemented');
}
