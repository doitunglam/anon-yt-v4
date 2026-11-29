import { z } from 'zod';

export const AGENT_JOBS_QUEUE = 'agent-jobs' as const;

export function runEventsChannel(runId: string): string {
  return `run:${runId}:events`;
}

export function runControlChannel(runId: string): string {
  return `run:${runId}:control`;
}

export const RunControlMessageSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('cancel'),
    runId: z.string().min(1),
    reason: z.string().optional(),
    traceparent: z.string().optional(),
  }),
  z.object({
    action: z.literal('approve'),
    runId: z.string().min(1),
    approved: z.boolean(),
    note: z.string().optional(),
    traceparent: z.string().optional(),
  }),
  z.object({
    action: z.literal('steer'),
    runId: z.string().min(1),
    message: z.string().min(1),
    traceparent: z.string().optional(),
  }),
]);

export type RunControlMessage = z.infer<typeof RunControlMessageSchema>;
