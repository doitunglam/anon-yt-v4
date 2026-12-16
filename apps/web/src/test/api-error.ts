import { ApiError } from '../shared/api';

/**
 * A refusal as the real API client hands it to the page: the server answers `{ code, status,
 * message }` and the oRPC client turns that body into an `ORPCError` whose `message` is the server's
 * own words. Fixtures throw this, never `new Error('CONFLICT: …')`, which no real client produces and
 * which would put a raw code token in front of the owner.
 */
export function apiRefusal(
  code: 'CONFLICT' | 'NOT_FOUND' | 'BAD_REQUEST',
  message: string,
): ApiError<string, unknown> {
  const status = code === 'CONFLICT' ? 409 : code === 'NOT_FOUND' ? 404 : 400;
  return new ApiError(code, { status, message });
}
