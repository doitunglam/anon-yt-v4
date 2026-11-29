import { ORPCError } from '@orpc/nest';
import { RunNotFoundError } from '../domain/run.js';

export function rethrowAsOrpcError(error: unknown): never {
  if (error instanceof RunNotFoundError) {
    throw new ORPCError('NOT_FOUND', { message: error.message });
  }
  throw error;
}
