import { z } from 'zod';

export const HealthStatusSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
});

export const JobStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
]);

export const JobKindSchema = z.enum(['job', 'series_plan', 'playbook-move', 'episode']);

export const JobSchema = z.object({
  runId: z.string().min(1),
  kind: JobKindSchema.optional(),
  seriesId: z.string().min(1).nullable().optional(),
  channelId: z.string().min(1).nullable().optional(),
  moveId: z.string().min(1).nullable().optional(),
  episodeId: z.string().min(1).nullable().optional(),
  /** Names of what the run works on: absent where the kind has none, `null` once deleted. */
  channelName: z.string().nullable().optional(),
  seriesTitle: z.string().nullable().optional(),
  episodeTitle: z.string().nullable().optional(),
  moveName: z.string().nullable().optional(),
  status: JobStatusSchema,
  /** `jobs.list` only: a newer run exists for the same episode, series plan or playbook move. */
  replaced: z.boolean().optional(),
  prompt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const CreateJobInputSchema = z.object({
  prompt: z.string().min(1),
});

export const CreateJobOutputSchema = z.object({
  runId: z.string().min(1),
});

export const GetJobInputSchema = z.object({
  runId: z.string().min(1),
});

export const ListJobsOutputSchema = z.array(JobSchema);

export const JobEventsInputSchema = z.object({
  runId: z.string().min(1),
  afterSeq: z.number().int().nonnegative().optional(),
});

export const ApproveJobInputSchema = z.object({
  runId: z.string().min(1),
  approved: z.boolean(),
  note: z.string().optional(),
});

export const CancelJobInputSchema = z.object({
  runId: z.string().min(1),
});

export const OkOutputSchema = z.object({
  ok: z.boolean(),
});

export type HealthStatus = z.infer<typeof HealthStatusSchema>;
export type JobKind = z.infer<typeof JobKindSchema>;
export type JobStatus = z.infer<typeof JobStatusSchema>;
export type Job = z.infer<typeof JobSchema>;
export type CreateJobInput = z.infer<typeof CreateJobInputSchema>;
export type CreateJobOutput = z.infer<typeof CreateJobOutputSchema>;
export type GetJobInput = z.infer<typeof GetJobInputSchema>;
export type ListJobsOutput = z.infer<typeof ListJobsOutputSchema>;
export type JobEventsInput = z.infer<typeof JobEventsInputSchema>;
export type ApproveJobInput = z.infer<typeof ApproveJobInputSchema>;
export type CancelJobInput = z.infer<typeof CancelJobInputSchema>;
export type OkOutput = z.infer<typeof OkOutputSchema>;
