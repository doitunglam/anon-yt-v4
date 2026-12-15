import { eventIterator, oc } from '@orpc/contract';
import {
  ChannelDetailSchema,
  CreateChannelInputSchema,
  DeleteChannelInputSchema,
  FieldValuesOutputSchema,
  GetChannelInputSchema,
  GetFieldValuesInputSchema,
  ListChannelsOutputSchema,
  ListPresetsOutputSchema,
  SetFieldDefinitionsInputSchema,
  SetFieldValuesInputSchema,
  SetStepReviewInputSchema,
  UpdateChannelInputSchema,
  UpdateOutputPlanInputSchema,
} from './channel-schemas.js';
import { AgentEventSchema } from './events.js';
import {
  ApproveJobInputSchema,
  CancelJobInputSchema,
  CreateJobInputSchema,
  CreateJobOutputSchema,
  GetJobInputSchema,
  HealthStatusSchema,
  JobEventsInputSchema,
  JobSchema,
  ListJobsOutputSchema,
  OkOutputSchema,
} from './schemas.js';
import {
  ApproveSeriesPlanInputSchema,
  ApproveSeriesPlanOutputSchema,
  CreateSeriesInputSchema,
  DeleteSeriesInputSchema,
  GetSeriesInputSchema,
  ListSeriesInputSchema,
  ListSeriesOutputSchema,
  RetrySeriesPlanTaskInputSchema,
  RetrySeriesPlanTaskOutputSchema,
  ReworkSeriesPlanInputSchema,
  ReworkSeriesPlanOutputSchema,
  SeriesDetailSchema,
  SeriesPlanEventsInputSchema,
  StartSeriesPlanInputSchema,
  StartSeriesPlanOutputSchema,
  UpdateSeriesInputSchema,
} from './series-schemas.js';

export const contract = {
  health: {
    get: oc
      .route({
        method: 'GET',
        path: '/health',
        summary: 'Get API health status',
      })
      .output(HealthStatusSchema),
  },
  jobs: {
    create: oc
      .route({
        method: 'POST',
        path: '/jobs',
        summary: 'Enqueue a new agent job',
      })
      .input(CreateJobInputSchema)
      .output(CreateJobOutputSchema),
    get: oc
      .route({
        method: 'GET',
        path: '/jobs/{runId}',
        summary: 'Get job status by runId',
      })
      .input(GetJobInputSchema)
      .output(JobSchema),
    list: oc
      .route({
        method: 'GET',
        path: '/jobs',
        summary: 'List all agent jobs',
      })
      .output(ListJobsOutputSchema),
    events: oc
      .route({
        method: 'GET',
        path: '/jobs/{runId}/events',
        summary: 'Stream job events via SSE (resumable by seq)',
      })
      .input(JobEventsInputSchema)
      .output(eventIterator(AgentEventSchema)),
    approve: oc
      .route({
        method: 'POST',
        path: '/jobs/{runId}/approve',
        summary: 'Approve or reject a paused agent job',
      })
      .input(ApproveJobInputSchema)
      .output(OkOutputSchema),
    cancel: oc
      .route({
        method: 'POST',
        path: '/jobs/{runId}/cancel',
        summary: 'Cancel a running or queued agent job',
      })
      .input(CancelJobInputSchema)
      .output(OkOutputSchema),
  },
  channels: {
    list: oc
      .route({
        method: 'GET',
        path: '/channels',
        summary: 'List all channels with summaries and minimal activity',
      })
      .output(ListChannelsOutputSchema),
    listPresets: oc
      .route({
        method: 'GET',
        path: '/channels/presets',
        summary: 'List available niche presets, episode steps, and output kind metadata',
      })
      .output(ListPresetsOutputSchema),
    create: oc
      .route({
        method: 'POST',
        path: '/channels',
        summary: 'Create a new channel seeded from a niche preset or custom empty plan',
      })
      .input(CreateChannelInputSchema)
      .output(ChannelDetailSchema),
    get: oc
      .route({
        method: 'GET',
        path: '/channels/{channelId}',
        summary:
          'Get full channel detail including output plan, validation, review map, and fields',
      })
      .input(GetChannelInputSchema)
      .output(ChannelDetailSchema),
    update: oc
      .route({
        method: 'PATCH',
        path: '/channels/{channelId}',
        summary: 'Update channel name, language, or lean description',
      })
      .input(UpdateChannelInputSchema)
      .output(ChannelDetailSchema),
    delete: oc
      .route({
        method: 'DELETE',
        path: '/channels/{channelId}',
        summary: 'Delete a channel and cascade its output plan and custom field values',
      })
      .input(DeleteChannelInputSchema)
      .output(OkOutputSchema),
    updateOutputPlan: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/output-plan',
        summary: 'Replace channel output types and salvage mode',
      })
      .input(UpdateOutputPlanInputSchema)
      .output(ChannelDetailSchema),
    setStepReview: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/review-map/{step}',
        summary: 'Bulk-set approvers for all output types in a step',
      })
      .input(SetStepReviewInputSchema)
      .output(ChannelDetailSchema),
    setFieldDefinitions: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/fields/{level}',
        summary: 'Replace active custom field definitions for a level (soft-removing omitted keys)',
      })
      .input(SetFieldDefinitionsInputSchema)
      .output(ChannelDetailSchema),
    getFieldValues: oc
      .route({
        method: 'GET',
        path: '/channels/{channelId}/field-values/{level}/{entityId}',
        summary: 'Read stored custom field values for a channel, series, or episode entity',
      })
      .input(GetFieldValuesInputSchema)
      .output(FieldValuesOutputSchema),
    setFieldValues: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/field-values/{level}/{entityId}',
        summary: 'Merge owner-filled custom field values (null clears a key)',
      })
      .input(SetFieldValuesInputSchema)
      .output(FieldValuesOutputSchema),
  },
  series: {
    list: oc
      .route({
        method: 'GET',
        path: '/channels/{channelId}/series',
        summary: 'List all series belonging to a channel',
      })
      .input(ListSeriesInputSchema)
      .output(ListSeriesOutputSchema),
    create: oc
      .route({
        method: 'POST',
        path: '/channels/{channelId}/series',
        summary: 'Create a new series under a channel',
      })
      .input(CreateSeriesInputSchema)
      .output(SeriesDetailSchema),
    get: oc
      .route({
        method: 'GET',
        path: '/series/{seriesId}',
        summary:
          'Get full series detail, plan, scoped review run, planned episodes, and series custom fields',
      })
      .input(GetSeriesInputSchema)
      .output(SeriesDetailSchema),
    update: oc
      .route({
        method: 'PATCH',
        path: '/series/{seriesId}',
        summary: 'Update series metadata (title, topic, episodeCount)',
      })
      .input(UpdateSeriesInputSchema)
      .output(SeriesDetailSchema),
    delete: oc
      .route({
        method: 'DELETE',
        path: '/series/{seriesId}',
        summary: 'Delete a series and cascade its planned episodes and custom field values',
      })
      .input(DeleteSeriesInputSchema)
      .output(OkOutputSchema),
    startPlan: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan',
        summary: 'Validate channel output plan readiness and enqueue a series-plan job',
      })
      .input(StartSeriesPlanInputSchema)
      .output(StartSeriesPlanOutputSchema),
    approvePlan: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan/approve',
        summary: 'Approve a proposed series plan to materialize ordered planned episodes',
      })
      .input(ApproveSeriesPlanInputSchema)
      .output(ApproveSeriesPlanOutputSchema),
    reworkPlan: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan/rework',
        summary: 'Rework a series plan with owner notes while preserving non-planned episodes',
      })
      .input(ReworkSeriesPlanInputSchema)
      .output(ReworkSeriesPlanOutputSchema),
    retryPlanTask: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan/retry',
        summary: 'Retry only the failed task on a failed series plan run',
      })
      .input(RetrySeriesPlanTaskInputSchema)
      .output(RetrySeriesPlanTaskOutputSchema),
    planEvents: oc
      .route({
        method: 'GET',
        path: '/series/{seriesId}/plan/events',
        summary: 'Stream series plan job events via SSE (resumable by seq)',
      })
      .input(SeriesPlanEventsInputSchema)
      .output(eventIterator(AgentEventSchema)),
  },
};

export type AppContract = typeof contract;
