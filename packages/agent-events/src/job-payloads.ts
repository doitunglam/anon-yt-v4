import { z } from 'zod';

/**
 * The BullMQ job payloads the API (producer) enqueues and the worker (consumer)
 * validates, shared so neither side can drift from the other. Both ends parse
 * with these schemas: the API before `queue.add` and the worker before it runs
 * the graph (AGENTS.md "One owner per cross-app concern").
 */
export const StartJobDataSchema = z.object({
  kind: z.literal('start').optional(),
  runId: z.string().min(1),
  prompt: z.string().min(1),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const ResumeJobDataSchema = z.object({
  kind: z.literal('resume').optional(),
  runId: z.string().min(1),
  approved: z.boolean(),
  note: z.string().optional(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export type StartJobData = z.infer<typeof StartJobDataSchema>;
export type ResumeJobData = z.infer<typeof ResumeJobDataSchema>;
