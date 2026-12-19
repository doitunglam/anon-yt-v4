import { onError, ORPCError } from '@orpc/nest';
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
import {
  EpisodeRunManagedOnEpisodePageError,
  PlaybookRunManagedOnPlaybookPageError,
  RunNotFoundError,
  SeriesRunManagedOnSeriesPageError,
} from '../domain/run.js';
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
  if (
    error instanceof SeriesPlanConflictError ||
    error instanceof PlaybookConflictError ||
    error instanceof SeriesRunManagedOnSeriesPageError ||
    error instanceof PlaybookRunManagedOnPlaybookPageError ||
    error instanceof EpisodeRunManagedOnEpisodePageError
  ) {
    throw new ORPCError('CONFLICT', { message: error.message });
  }
  throw error;
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Symbol.asyncIterator in value &&
    typeof (value as Record<PropertyKey, unknown>)[Symbol.asyncIterator] === 'function'
  );
}

async function* mapAsyncIterableErrors<T, TReturn = void>(
  source: AsyncIterable<T, TReturn>,
): AsyncGenerator<T, TReturn, void> {
  try {
    return yield* source;
  } catch (error) {
    rethrowAsOrpcError(error);
  }
}

const mapRejectedError = onError((error) => {
  rethrowAsOrpcError(error);
});

/**
 * Single oRPC error-mapping interceptor shared by `ORPCModule.forRoot` and the WS `RPCHandler`.
 * Uses oRPC's `onError` for rejected promises and wraps returned async iterables (SSE event
 * streams) so errors thrown during iteration map to the exact same `ORPCError`.
 */
export async function domainErrorInterceptor<T>(options: {
  next: () => T | Promise<T>;
}): Promise<T> {
  const result = (await mapRejectedError(options)) as T;
  if (isAsyncIterable(result)) {
    return mapAsyncIterableErrors(result) as unknown as T;
  }
  return result;
}

/**
 * Procedure-level middleware delegating to the same `rethrowAsOrpcError` mapper so unit/IT tests
 * that invoke a controller's procedure directly via `call()` (outside `ORPCModule`) observe the
 * same `ORPCError` mapping.
 */
export async function mapDomainErrorsMiddleware<T>({
  next,
}: {
  next: () => T | PromiseLike<T>;
}): Promise<T> {
  try {
    const result = await next();
    if (isAsyncIterable(result)) {
      return mapAsyncIterableErrors(result) as unknown as T;
    }
    if (
      typeof result === 'object' &&
      result !== null &&
      'output' in result &&
      isAsyncIterable((result as { output?: unknown }).output)
    ) {
      return {
        ...result,
        output: mapAsyncIterableErrors((result as { output: AsyncIterable<unknown> }).output),
      } as T;
    }
    return result;
  } catch (error) {
    rethrowAsOrpcError(error);
  }
}
