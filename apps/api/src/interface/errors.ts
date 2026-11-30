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
import {
  InvalidPlaybookInputError,
  MoveNotFoundError,
  MoveVersionNotFoundError,
  PlaybookConflictError,
} from '../domain/playbook.js';
import { RunNotFoundError } from '../domain/run.js';
import {
  AssistantConflictError,
  AssistantNotFoundError,
  AssistantValidationError,
} from '../domain/assistant.js';
import {
  InvalidSeriesInputError,
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
} from '../domain/series.js';

export function rethrowAsOrpcError(error: unknown): never {
  if (
    error instanceof RunNotFoundError ||
    error instanceof ChannelNotFoundError ||
    error instanceof SeriesNotFoundError ||
    error instanceof MoveNotFoundError ||
    error instanceof MoveVersionNotFoundError ||
    error instanceof AssistantNotFoundError
  ) {
    throw new ORPCError('NOT_FOUND', { message: error.message });
  }
  if (
    error instanceof ChannelRequestConflictError ||
    error instanceof ChannelChangedError ||
    error instanceof OutputPlanChangedError ||
    error instanceof FieldDefinitionsChangedError ||
    error instanceof AssistantConflictError
  ) {
    throw new ORPCError('CONFLICT', { message: error.message });
  }
  if (
    error instanceof InvalidChannelInputError ||
    error instanceof InvalidFieldDefinitionError ||
    error instanceof InvalidFieldValueError ||
    error instanceof InvalidSeriesInputError ||
    error instanceof SeriesPlanNotReadyError ||
    error instanceof InvalidPlaybookInputError ||
    error instanceof AssistantValidationError
  ) {
    throw new ORPCError('BAD_REQUEST', { message: error.message });
  }
  if (error instanceof SeriesPlanConflictError || error instanceof PlaybookConflictError) {
    throw new ORPCError('CONFLICT', { message: error.message });
  }
  throw error;
}
