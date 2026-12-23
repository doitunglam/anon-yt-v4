import type { AgentEvent } from '@aio/contract';

/**
 * The `payload` column of `run_events` stores an event's variant-specific fields
 * only: `runId`, `seq`, `type`, `traceId` and `ts` live in their own columns.
 * The API's run repository (writer of the first `queued` event) and the worker's
 * event store (writer of every later event) share this so the two stay identical.
 */
export function extractEventPayload(event: AgentEvent): Record<string, unknown> {
  const record: Record<string, unknown> = { ...event };
  delete record.runId;
  delete record.seq;
  delete record.type;
  delete record.traceId;
  delete record.ts;
  return record;
}
