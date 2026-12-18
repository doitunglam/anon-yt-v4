import { z } from 'zod';
import { FieldDefinitionSchema, FieldValuesMapSchema } from './channel-schemas.js';

export const SERIES_PLAN_STATUSES = [
  'none',
  'drafting',
  'proposed',
  'approved',
  'failed',
] as const;
export const SeriesPlanStatusSchema = z.enum(SERIES_PLAN_STATUSES);

export const SERIES_PLAN_TASK_NAMES = [
  'series.plan.draft',
  'series.plan.measure',
  'series.plan.review',
  'series.plan.revise',
  'series.plan.materialize',
] as const;
export const SeriesPlanTaskNameSchema = z.enum(SERIES_PLAN_TASK_NAMES);

/**
 * Every episode status across both stages.
 *
 * Series defines `planned` (from an approved slate) and `scripting` (a _kept_ episode a rework
 * never replaces, REQ-series-009.S1); Video adds the production lifecycle
 * `waiting | producing | held | failed | cancelled | done` (REQ-video-002, REQ-video-019).
 * The union keeps a kept episode readable by `series.get` / GET / PATCH / rework while giving
 * the Video pipeline its own statuses; each stage only ever acts on the statuses it owns
 * (e.g. `episodes.produce` admits `planned` and `cancelled` only, REQ-video-001.S1).
 */
export const EPISODE_STATUSES = [
  'planned',
  'scripting',
  'waiting',
  'producing',
  'held',
  'failed',
  'cancelled',
  'done',
] as const;
export const EpisodeStatusSchema = z.enum(EPISODE_STATUSES);

export const SERIES_TITLE_MAX_CHARS = 160;
export const SERIES_TOPIC_MAX_CHARS = 2000;
export const SERIES_EPISODE_COUNT_MIN = 1;
export const SERIES_EPISODE_COUNT_MAX = 20;
export const SERIES_EPISODE_COUNT_DEFAULT = 5;

export const PlanEpisodeIdeaSchema = z.object({
  order: z.number().int().positive(),
  title: z.string().trim().min(1),
  question: z.string().trim().min(1),
  pitch: z.string().trim().min(1),
  demand: z.string().default(''),
  surprise: z.string().default(''),
  cost: z.string().default(''),
});

export const SeriesPlanSchema = z.object({
  premise: z.string().trim().min(1),
  promise: z.string().trim().min(1),
  episodes: z.array(PlanEpisodeIdeaSchema).min(1),
});

export const ChecklistItemResultSchema = z.object({
  criterion: z.string().min(1),
  passed: z.boolean(),
  note: z.string(),
});

export const ReviewRoundSchema = z.object({
  round: z.number().int().positive(),
  checks: z.array(ChecklistItemResultSchema),
  allPassed: z.boolean(),
});

export const PlanReviewRunSchema = z.object({
  passed: z.boolean(),
  rounds: z.array(ReviewRoundSchema),
});

export const PlannedEpisodeSchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  channelId: z.string().min(1),
  order: z.number().int().positive(),
  title: z.string().min(1),
  question: z.string().min(1),
  pitch: z.string().min(1),
  demand: z.string(),
  surprise: z.string(),
  cost: z.string(),
  status: EpisodeStatusSchema,
  linePosition: z.number().int().positive().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const SeriesSummarySchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  title: z.string().min(1),
  topic: z.string(),
  episodeCount: z.number().int().min(SERIES_EPISODE_COUNT_MIN).max(SERIES_EPISODE_COUNT_MAX),
  planStatus: SeriesPlanStatusSchema,
  plannedEpisodeCount: z.number().int().nonnegative(),
  activeRunId: z.string().min(1).nullable(),
  failedTask: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const SeriesDetailSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  title: z.string().min(1),
  topic: z.string(),
  episodeCount: z.number().int().min(SERIES_EPISODE_COUNT_MIN).max(SERIES_EPISODE_COUNT_MAX),
  planStatus: SeriesPlanStatusSchema,
  plan: SeriesPlanSchema.nullable(),
  reviewRun: PlanReviewRunSchema.nullable(),
  activeRunId: z.string().min(1).nullable(),
  failedTask: z.string().nullable(),
  failedError: z.string().nullable(),
  episodes: z.array(PlannedEpisodeSchema),
  fieldDefinitions: z.array(FieldDefinitionSchema),
  fieldValues: FieldValuesMapSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ListSeriesInputSchema = z.object({
  channelId: z.string().min(1),
});

export const ListSeriesOutputSchema = z.array(SeriesSummarySchema);

export const CreateSeriesInputSchema = z.object({
  channelId: z.string().min(1),
  title: z.string().trim().min(1).max(SERIES_TITLE_MAX_CHARS),
  topic: z.string().trim().max(SERIES_TOPIC_MAX_CHARS).optional(),
  episodeCount: z
    .number()
    .int()
    .min(SERIES_EPISODE_COUNT_MIN)
    .max(SERIES_EPISODE_COUNT_MAX)
    .optional(),
});

export const GetSeriesInputSchema = z.object({
  seriesId: z.string().min(1),
});

export const UpdateSeriesInputSchema = z.object({
  seriesId: z.string().min(1),
  title: z.string().trim().min(1).max(SERIES_TITLE_MAX_CHARS).optional(),
  topic: z.string().trim().max(SERIES_TOPIC_MAX_CHARS).optional(),
  episodeCount: z
    .number()
    .int()
    .min(SERIES_EPISODE_COUNT_MIN)
    .max(SERIES_EPISODE_COUNT_MAX)
    .optional(),
});

export const DeleteSeriesInputSchema = z.object({
  seriesId: z.string().min(1),
});

export const StartSeriesPlanInputSchema = z.object({
  seriesId: z.string().min(1),
});

export const StartSeriesPlanOutputSchema = z.object({
  runId: z.string().min(1),
  series: SeriesDetailSchema,
});

export const ApproveSeriesPlanInputSchema = z.object({
  seriesId: z.string().min(1),
  note: z.string().trim().max(SERIES_TOPIC_MAX_CHARS).optional(),
});

export const ApproveSeriesPlanOutputSchema = z.object({
  ok: z.boolean(),
  runId: z.string().min(1),
});

export const ReworkSeriesPlanInputSchema = z.object({
  seriesId: z.string().min(1),
  notes: z.string().trim().min(1).max(SERIES_TOPIC_MAX_CHARS),
});

export const ReworkSeriesPlanOutputSchema = z.object({
  runId: z.string().min(1),
  series: SeriesDetailSchema,
});

export const RetrySeriesPlanTaskInputSchema = z.object({
  seriesId: z.string().min(1),
});

export const RetrySeriesPlanTaskOutputSchema = z.object({
  runId: z.string().min(1),
  failedTask: z.string().min(1),
});

export const SeriesPlanEventsInputSchema = z.object({
  seriesId: z.string().min(1),
  afterSeq: z.number().int().nonnegative().optional(),
});

export type SeriesPlanStatus = z.infer<typeof SeriesPlanStatusSchema>;
export type SeriesPlanTaskName = z.infer<typeof SeriesPlanTaskNameSchema>;
export type EpisodeStatus = z.infer<typeof EpisodeStatusSchema>;
export type PlanEpisodeIdea = z.infer<typeof PlanEpisodeIdeaSchema>;
export type SeriesPlan = z.infer<typeof SeriesPlanSchema>;
export type ChecklistItemResult = z.infer<typeof ChecklistItemResultSchema>;
export type ReviewRound = z.infer<typeof ReviewRoundSchema>;
export type PlanReviewRun = z.infer<typeof PlanReviewRunSchema>;
export type PlannedEpisode = z.infer<typeof PlannedEpisodeSchema>;
export type SeriesSummary = z.infer<typeof SeriesSummarySchema>;
export type SeriesDetail = z.infer<typeof SeriesDetailSchema>;
export type ListSeriesInput = z.infer<typeof ListSeriesInputSchema>;
export type ListSeriesOutput = z.infer<typeof ListSeriesOutputSchema>;
export type CreateSeriesInput = z.infer<typeof CreateSeriesInputSchema>;
export type GetSeriesInput = z.infer<typeof GetSeriesInputSchema>;
export type UpdateSeriesInput = z.infer<typeof UpdateSeriesInputSchema>;
export type DeleteSeriesInput = z.infer<typeof DeleteSeriesInputSchema>;
export type StartSeriesPlanInput = z.infer<typeof StartSeriesPlanInputSchema>;
export type StartSeriesPlanOutput = z.infer<typeof StartSeriesPlanOutputSchema>;
export type ApproveSeriesPlanInput = z.infer<typeof ApproveSeriesPlanInputSchema>;
export type ApproveSeriesPlanOutput = z.infer<typeof ApproveSeriesPlanOutputSchema>;
export type ReworkSeriesPlanInput = z.infer<typeof ReworkSeriesPlanInputSchema>;
export type ReworkSeriesPlanOutput = z.infer<typeof ReworkSeriesPlanOutputSchema>;
export type RetrySeriesPlanTaskInput = z.infer<typeof RetrySeriesPlanTaskInputSchema>;
export type RetrySeriesPlanTaskOutput = z.infer<typeof RetrySeriesPlanTaskOutputSchema>;
export type SeriesPlanEventsInput = z.infer<typeof SeriesPlanEventsInputSchema>;
