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
};

export type AppContract = typeof contract;
