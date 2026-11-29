import { ORPCError } from '@orpc/nest';
import {
  ChannelChangedError,
  ChannelNotFoundError,
  ChannelRequestConflictError,
  FieldDefinitionsChangedError,
  InvalidChannelInputError,
  InvalidFieldDefinitionError,
  InvalidFieldValueError,
  OutputPlanChangedError,
} from '../domain/channel.js';
import { RunNotFoundError } from '../domain/run.js';

export function rethrowAsOrpcError(error: unknown): never {
  if (error instanceof RunNotFoundError || error instanceof ChannelNotFoundError) {
    throw new ORPCError('NOT_FOUND', { message: error.message });
  }
  if (
    error instanceof ChannelRequestConflictError ||
    error instanceof ChannelChangedError ||
    error instanceof OutputPlanChangedError ||
    error instanceof FieldDefinitionsChangedError
  ) {
    throw new ORPCError('CONFLICT', { message: error.message });
  }
  if (
    error instanceof InvalidChannelInputError ||
    error instanceof InvalidFieldDefinitionError ||
    error instanceof InvalidFieldValueError
  ) {
    throw new ORPCError('BAD_REQUEST', { message: error.message });
  }
  throw error;
}
