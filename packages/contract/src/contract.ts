import { eventIterator, oc } from '@orpc/contract';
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
};

export type AppContract = typeof contract;
