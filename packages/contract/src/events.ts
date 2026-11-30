import { z } from 'zod';

export const AgentEventBaseSchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  traceId: z.string().min(1),
  ts: z.string().min(1),
});

export const QueuedEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('queued'),
});

export const RunningEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('running'),
  workerId: z.string().optional(),
});

export const StepEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('step'),
  node: z.string().min(1),
  detail: z.string().optional(),
});

export const ToolCallEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('tool.call'),
  callId: z.string().min(1),
  toolName: z.string().min(1),
  argsSummary: z.string().optional(),
});

export const ToolResultEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('tool.result'),
  callId: z.string().min(1),
  toolName: z.string().min(1),
  ok: z.boolean(),
  outputSummary: z.string().optional(),
});

export const MessageDeltaEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('message.delta'),
  delta: z.string(),
});

export const AwaitingApprovalEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('awaiting_approval'),
  prompt: z.string(),
  interruptId: z.string().optional(),
});

export const ResumedEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('resumed'),
  approved: z.boolean(),
  note: z.string().optional(),
});

export const CompletedEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('completed'),
  output: z.string().optional(),
});

export const FailedEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('failed'),
  error: z.string(),
  code: z.string().optional(),
  failedTask: z.string().optional(),
});

export const CancelledEventSchema = AgentEventBaseSchema.extend({
  type: z.literal('cancelled'),
  /** `owner` (owner cancelled) or `superseded` (job lost its claim); free text otherwise. */
  reason: z.string().optional(),
});

export const AgentEventSchema = z.discriminatedUnion('type', [
  QueuedEventSchema,
  RunningEventSchema,
  StepEventSchema,
  ToolCallEventSchema,
  ToolResultEventSchema,
  MessageDeltaEventSchema,
  AwaitingApprovalEventSchema,
  ResumedEventSchema,
  CompletedEventSchema,
  FailedEventSchema,
  CancelledEventSchema,
]);

export type AgentEventBase = z.infer<typeof AgentEventBaseSchema>;
export type QueuedEvent = z.infer<typeof QueuedEventSchema>;
export type RunningEvent = z.infer<typeof RunningEventSchema>;
export type StepEvent = z.infer<typeof StepEventSchema>;
export type ToolCallEvent = z.infer<typeof ToolCallEventSchema>;
export type ToolResultEvent = z.infer<typeof ToolResultEventSchema>;
export type MessageDeltaEvent = z.infer<typeof MessageDeltaEventSchema>;
export type AwaitingApprovalEvent = z.infer<typeof AwaitingApprovalEventSchema>;
export type ResumedEvent = z.infer<typeof ResumedEventSchema>;
export type CompletedEvent = z.infer<typeof CompletedEventSchema>;
export type FailedEvent = z.infer<typeof FailedEventSchema>;
export type CancelledEvent = z.infer<typeof CancelledEventSchema>;
export type AgentEvent = z.infer<typeof AgentEventSchema>;
export type AgentEventType = AgentEvent['type'];
