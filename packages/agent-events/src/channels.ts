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
/**
 * Every BullMQ queue the app uses. The web e2e and API e2e layers share this list so an entry
 * point clears all of them from one source of truth (a queue added for the app is added here once).
 */
export const E2E_QUEUE_NAMES = [AGENT_JOBS_QUEUE] as const;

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
  /** Plan thread (LangGraph thread_id) of the run; defaults to runId (REQ-series-010 M4). */
  threadId: z.string().min(1).optional(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

/**
 * The start input of a run (design.md → Definitions → Start input): the start payload's fields
 * without `kind`, `runId` and the trace carriers. Stored with the run and carried by a retry so a
 * retry of an empty plan thread can run from it (REQ-series-011 M5).
 */
export const SeriesPlanStartInputSchema = SeriesPlanStartJobDataSchema.omit({
  kind: true,
  runId: true,
  traceId: true,
  traceparent: true,
  tracestate: true,
});

export const SeriesPlanRetryJobDataSchema = z.object({
  kind: z.literal(SERIES_PLAN_RETRY_JOB),
  runId: z.string().min(1),
  seriesId: z.string().min(1),
  failedTask: z.string().min(1),
  /** The failed attempt's start input; used when the plan thread has no checkpoint (M6). */
  startInput: SeriesPlanStartInputSchema.optional(),
  /** Plan thread to resume; the retry's own run id is new (REQ-series-011 M2). Defaults to runId. */
  threadId: z.string().min(1).optional(),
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
  /**
   * The version's stored checkpoint thread (LangGraph thread_id), never the newest retry run's
   * id; defaults to runId (REQ-playbook-020 M5, N4).
   */
  threadId: z.string().min(1).optional(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

/**
 * The start input of a run (design.md → Definitions → Start input): the start payload's fields
 * without `kind`, `runId` and the trace carriers. Stored with the run and carried by a retry so a
 * retry of an empty plan thread can run from it (REQ-playbook-019 M2).
 */
export const PlaybookMoveStartInputSchema = z.object({
  versionId: z.string().min(1),
  moveId: z.string().min(1).optional(),
  key: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  versionNumber: z.number().int().positive().optional(),
  mode: z.enum(['create', 'revise']),
  sceneNeed: SceneNeedInputSchema.nullable().optional(),
  initialSpec: MoveSpecSchema,
  ownerNotes: z.string().optional(),
  checklist: z.array(z.string()).min(1),
  maxRounds: z.number().int().positive().default(3),
});

export const PlaybookMoveRetryJobDataSchema = z.object({
  kind: z.literal(PLAYBOOK_MOVE_RETRY_JOB),
  runId: z.string().min(1),
  moveId: z.string().min(1),
  versionId: z.string().min(1),
  failedTask: z.string().min(1),
  retryCount: z.number().int().positive(),
  /** Checkpoint thread to resume; the retry's own run id is new (REQ-playbook-016 N3). */
  threadId: z.string().min(1).optional(),
  /** The failed attempt's committed start input, for a retry whose thread has no checkpoint. */
  startInput: PlaybookMoveStartInputSchema.optional(),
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
export type SeriesPlanStartInput = z.infer<typeof SeriesPlanStartInputSchema>;
export type SeriesPlanResumeJobData = z.infer<typeof SeriesPlanResumeJobDataSchema>;
export type SeriesPlanRetryJobData = z.infer<typeof SeriesPlanRetryJobDataSchema>;
export type SeriesPlanJobData = z.infer<typeof SeriesPlanJobDataSchema>;
export type PlaybookMoveStartJobData = z.infer<typeof PlaybookMoveStartJobDataSchema>;
export type PlaybookMoveStartInput = z.infer<typeof PlaybookMoveStartInputSchema>;
export type PlaybookMoveResumeJobData = z.infer<typeof PlaybookMoveResumeJobDataSchema>;
export type PlaybookMoveRetryJobData = z.infer<typeof PlaybookMoveRetryJobDataSchema>;
export type PlaybookMoveJobData = z.infer<typeof PlaybookMoveJobDataSchema>;
