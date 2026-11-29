import type { AgentEvent, JobStatus } from '@aio/contract';

export interface Run {
  id: string;
  status: JobStatus;
  prompt: string;
  createdAt: Date;
  updatedAt: Date;
}

export class RunNotFoundError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Run not found: ${runId}`);
    this.name = 'RunNotFoundError';
    this.runId = runId;
  }
}

export const TERMINAL_EVENT_TYPES = new Set<AgentEvent['type']>([
  'completed',
  'failed',
  'cancelled',
]);

export const TERMINAL_RUN_STATUSES = new Set<JobStatus>([
  'completed',
  'failed',
  'cancelled',
]);

export function isTerminalEvent(event: AgentEvent): boolean {
  return TERMINAL_EVENT_TYPES.has(event.type);
}

export function isTerminalStatus(status: JobStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}
