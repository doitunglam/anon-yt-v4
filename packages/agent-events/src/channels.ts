import {
  ApproverSchema,
  MoveSpecSchema,
  SceneNeedInputSchema,
  SeriesPlanSchema,
} from '@aio/contract';
import { z } from 'zod';

export const AGENT_JOBS_QUEUE = 'agent-jobs' as const;

export const SERIES_PLAN_START_JOB = 'series-plan:start' as const;
export const SERIES_PLAN_RESUME_JOB = 'series-plan:resume' as const;
export const SERIES_PLAN_RETRY_JOB = 'series-plan:retry' as const;

export const PLAYBOOK_MOVE_START_JOB = 'playbook-move:start' as const;
export const PLAYBOOK_MOVE_RESUME_JOB = 'playbook-move:resume' as const;
export const PLAYBOOK_MOVE_RETRY_JOB = 'playbook-move:retry' as const;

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

export const LockedEpisodeSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().positive(),
  title: z.string().min(1),
  question: z.string(),
  status: z.string().min(1),
});

export const SeriesPlanStartJobDataSchema = z.object({
  kind: z.literal(SERIES_PLAN_START_JOB),
  runId: z.string().min(1),
  seriesId: z.string().min(1),
  channelId: z.string().min(1),
  title: z.string().min(1),
  topic: z.string(),
  episodeCount: z.number().int().min(1).max(20),
  channelBrief: z.string(),
  customFields: z.record(z.string(), z.string()),
  planBrief: z.string(),
  checklist: z.array(z.string()),
  approver: ApproverSchema,
  mode: z.enum(['initial', 'rework']),
  ownerNotes: z.string().optional(),
  previousPlan: SeriesPlanSchema.nullable().optional(),
  lockedEpisodes: z.array(LockedEpisodeSchema).default([]),
  maxRounds: z.number().int().positive().default(3),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const SeriesPlanResumeJobDataSchema = z.object({
  kind: z.literal(SERIES_PLAN_RESUME_JOB),
  runId: z.string().min(1),
  seriesId: z.string().min(1),
  approved: z.boolean(),
  note: z.string().optional(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const SeriesPlanRetryJobDataSchema = z.object({
  kind: z.literal(SERIES_PLAN_RETRY_JOB),
  runId: z.string().min(1),
  seriesId: z.string().min(1),
  failedTask: z.string().min(1),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const SeriesPlanJobDataSchema = z.discriminatedUnion('kind', [
  SeriesPlanStartJobDataSchema,
  SeriesPlanResumeJobDataSchema,
  SeriesPlanRetryJobDataSchema,
]);

export const PlaybookMoveStartJobDataSchema = z.object({
  kind: z.literal(PLAYBOOK_MOVE_START_JOB),
  runId: z.string().min(1),
  moveId: z.string().min(1),
  versionId: z.string().min(1),
  key: z.string().min(1),
  name: z.string().min(1),
  versionNumber: z.number().int().positive(),
  mode: z.enum(['create', 'revise']),
  sceneNeed: SceneNeedInputSchema.nullable().optional(),
  initialSpec: MoveSpecSchema,
  ownerNotes: z.string().optional(),
  checklist: z.array(z.string()).min(1),
  maxRounds: z.number().int().positive().default(3),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const PlaybookMoveResumeJobDataSchema = z.object({
  kind: z.literal(PLAYBOOK_MOVE_RESUME_JOB),
  runId: z.string().min(1),
  moveId: z.string().min(1),
  versionId: z.string().min(1),
  approved: z.boolean(),
  note: z.string().optional(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const PlaybookMoveRetryJobDataSchema = z.object({
  kind: z.literal(PLAYBOOK_MOVE_RETRY_JOB),
  runId: z.string().min(1),
  moveId: z.string().min(1),
  versionId: z.string().min(1),
  failedTask: z.string().min(1),
  retryCount: z.number().int().positive(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

export const PlaybookMoveJobDataSchema = z.discriminatedUnion('kind', [
  PlaybookMoveStartJobDataSchema,
  PlaybookMoveResumeJobDataSchema,
  PlaybookMoveRetryJobDataSchema,
]);

export type RunControlMessage = z.infer<typeof RunControlMessageSchema>;
export type LockedEpisode = z.infer<typeof LockedEpisodeSchema>;
export type SeriesPlanStartJobData = z.infer<typeof SeriesPlanStartJobDataSchema>;
export type SeriesPlanResumeJobData = z.infer<typeof SeriesPlanResumeJobDataSchema>;
export type SeriesPlanRetryJobData = z.infer<typeof SeriesPlanRetryJobDataSchema>;
export type SeriesPlanJobData = z.infer<typeof SeriesPlanJobDataSchema>;
export type PlaybookMoveStartJobData = z.infer<typeof PlaybookMoveStartJobDataSchema>;
export type PlaybookMoveResumeJobData = z.infer<typeof PlaybookMoveResumeJobDataSchema>;
export type PlaybookMoveRetryJobData = z.infer<typeof PlaybookMoveRetryJobDataSchema>;
export type PlaybookMoveJobData = z.infer<typeof PlaybookMoveJobDataSchema>;
