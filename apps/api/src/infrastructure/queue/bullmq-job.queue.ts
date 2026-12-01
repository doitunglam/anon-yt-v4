import {
  AGENT_JOBS_QUEUE,
  ASSISTANT_TURN_JOB,
  EPISODE_ADMIT_JOB,
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  type PlaybookMoveResumeJobData,
  type PlaybookMoveRetryJobData,
  type PlaybookMoveStartJobData,
  type SeriesPlanResumeJobData,
  type SeriesPlanRetryJobData,
  type SeriesPlanStartJobData,
} from '@aio/agent-events';
import { SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api';
import { Queue } from 'bullmq';
import type { AssistantJobQueue } from '../../domain/assistant.js';
import type {
  EpisodeJobQueue,
  JobQueue,
  PlaybookJobQueue,
  ResumeJobPayload,
  SeriesJobQueue,
  StartJobPayload,
} from '../../domain/ports.js';
import { getLogger } from '../telemetry.js';
import { runSteeringKey } from '@aio/agent-events';
import { Redis } from 'ioredis';

const tracer = trace.getTracer('@aio/api-queue');

function injectTraceCarrier(): { traceparent?: string; tracestate?: string } {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return {
    traceparent: carrier.traceparent,
    tracestate: carrier.tracestate,
  };
}

function parseRedisConnection(redisUrl: string): {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db?: number;
  maxRetriesPerRequest: null;
} {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\//, '');
  const db = dbPath ? Number.parseInt(dbPath, 10) : undefined;

  return {
    host: parsed.hostname,
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    password: parsed.password || undefined,
    username: parsed.username || undefined,
    db: Number.isInteger(db) ? db : undefined,
    maxRetriesPerRequest: null,
  };
}

export class BullMqJobQueue
  implements JobQueue, SeriesJobQueue, PlaybookJobQueue, EpisodeJobQueue, AssistantJobQueue
{
  private readonly queue: Queue;
  private readonly steering: Redis;

  constructor(redisUrl: string, queuePrefix: string = 'bull') {
    // The prefix is the queue namespace of this process: `bull` (BullMQ's own default) unless the
    // caller sets one, so a test run or an isolation slot on a shared Redis server can never see or
    // consume another stack's jobs.
    this.queue = new Queue(AGENT_JOBS_QUEUE, {
      connection: parseRedisConnection(redisUrl),
      prefix: queuePrefix,
    });
    this.steering = new Redis(redisUrl);
  }

  async enqueueStart(payload: StartJobPayload): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.start',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.job_kind': 'start',
          'aio.prompt_length': payload.prompt.length,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            'start',
            {
              kind: 'start',
              runId: payload.runId,
              prompt: payload.prompt,
              traceId: payload.traceId,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-start`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              jobKind: 'start',
              promptLength: payload.prompt.length,
            },
            'enqueued agent start job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueueResume(payload: ResumeJobPayload): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.resume',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.job_kind': 'resume',
          'aio.approved': payload.approved,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add('resume', {
            kind: 'resume',
            runId: payload.runId,
            approved: payload.approved,
            note: payload.note,
            traceparent,
            tracestate,
          });
          getLogger().info(
            {
              runId: payload.runId,
              jobKind: 'resume',
              approved: payload.approved,
            },
            'enqueued agent resume job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueueSeriesPlanStart(payload: Omit<SeriesPlanStartJobData, 'kind'>): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.series_plan_start',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.series_id': payload.seriesId,
          'aio.channel_id': payload.channelId,
          'aio.job_kind': SERIES_PLAN_START_JOB,
          'aio.mode': payload.mode,
          'aio.episode_count': payload.episodeCount,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            SERIES_PLAN_START_JOB,
            {
              kind: SERIES_PLAN_START_JOB,
              ...payload,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-series-plan-start`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              seriesId: payload.seriesId,
              channelId: payload.channelId,
              jobKind: SERIES_PLAN_START_JOB,
              mode: payload.mode,
            },
            'enqueued series-plan start job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueueSeriesPlanResume(payload: Omit<SeriesPlanResumeJobData, 'kind'>): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.series_plan_resume',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.series_id': payload.seriesId,
          'aio.job_kind': SERIES_PLAN_RESUME_JOB,
          'aio.approved': payload.approved,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            SERIES_PLAN_RESUME_JOB,
            {
              kind: SERIES_PLAN_RESUME_JOB,
              ...payload,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-series-plan-resume`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              seriesId: payload.seriesId,
              jobKind: SERIES_PLAN_RESUME_JOB,
              approved: payload.approved,
            },
            'enqueued series-plan resume job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueueSeriesPlanRetry(payload: Omit<SeriesPlanRetryJobData, 'kind'>): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.series_plan_retry',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.series_id': payload.seriesId,
          'aio.job_kind': SERIES_PLAN_RETRY_JOB,
          'aio.failed_task': payload.failedTask,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            SERIES_PLAN_RETRY_JOB,
            {
              kind: SERIES_PLAN_RETRY_JOB,
              ...payload,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-series-plan-retry`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              seriesId: payload.seriesId,
              jobKind: SERIES_PLAN_RETRY_JOB,
              failedTask: payload.failedTask,
            },
            'enqueued series-plan retry job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueuePlaybookMoveStart(payload: Omit<PlaybookMoveStartJobData, 'kind'>): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.playbook_move_start',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.move_id': payload.moveId,
          'aio.move_version_id': payload.versionId,
          'aio.job_kind': PLAYBOOK_MOVE_START_JOB,
          'aio.mode': payload.mode,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            PLAYBOOK_MOVE_START_JOB,
            {
              kind: PLAYBOOK_MOVE_START_JOB,
              ...payload,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-playbook-move-start`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              moveId: payload.moveId,
              versionId: payload.versionId,
              jobKind: PLAYBOOK_MOVE_START_JOB,
              mode: payload.mode,
            },
            'enqueued playbook-move start job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueuePlaybookMoveResume(payload: Omit<PlaybookMoveResumeJobData, 'kind'>): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.playbook_move_resume',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.move_id': payload.moveId,
          'aio.move_version_id': payload.versionId,
          'aio.job_kind': PLAYBOOK_MOVE_RESUME_JOB,
          'aio.approved': payload.approved,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            PLAYBOOK_MOVE_RESUME_JOB,
            {
              kind: PLAYBOOK_MOVE_RESUME_JOB,
              ...payload,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-playbook-move-resume`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              moveId: payload.moveId,
              versionId: payload.versionId,
              jobKind: PLAYBOOK_MOVE_RESUME_JOB,
              approved: payload.approved,
            },
            'enqueued playbook-move resume job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  async enqueuePlaybookMoveRetry(payload: Omit<PlaybookMoveRetryJobData, 'kind'>): Promise<void> {
    await tracer.startActiveSpan(
      'bullmq.enqueue.playbook_move_retry',
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'bullmq',
          'messaging.destination.name': AGENT_JOBS_QUEUE,
          'aio.run_id': payload.runId,
          'aio.move_id': payload.moveId,
          'aio.move_version_id': payload.versionId,
          'aio.job_kind': PLAYBOOK_MOVE_RETRY_JOB,
          'aio.failed_task': payload.failedTask,
          'aio.retry_count': payload.retryCount,
        },
      },
      async (span) => {
        try {
          const { traceparent, tracestate } = injectTraceCarrier();
          await this.queue.add(
            PLAYBOOK_MOVE_RETRY_JOB,
            {
              kind: PLAYBOOK_MOVE_RETRY_JOB,
              ...payload,
              traceparent,
              tracestate,
            },
            {
              jobId: `${payload.runId}-playbook-move-retry-${payload.retryCount}`,
            },
          );
          getLogger().info(
            {
              runId: payload.runId,
              moveId: payload.moveId,
              versionId: payload.versionId,
              jobKind: PLAYBOOK_MOVE_RETRY_JOB,
              failedTask: payload.failedTask,
              retryCount: payload.retryCount,
            },
            'enqueued playbook-move retry job',
          );
          span.setStatus({ code: SpanStatusCode.OK });
        } catch (error) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  /** Enqueues one `assistant:turn` job (REQ-ai-support-002 M1). */
  async enqueueAssistantTurn(payload: {
    runId: string;
    turnId: string;
    threadId: string;
    mode: 'propose' | 'yolo';
    message: string;
    proposalId?: string | null;
    traceId?: string;
  }): Promise<void> {
    const { traceparent, tracestate } = injectTraceCarrier();
    await this.queue.add(
      ASSISTANT_TURN_JOB,
      {
        kind: ASSISTANT_TURN_JOB,
        ...payload,
        traceparent,
        tracestate,
      },
      { jobId: `${payload.runId}-assistant-turn` },
    );
  }

  /** Pushes an owner steering message onto the per-run steering queue (REQ-ai-support-002 M3). */
  async pushSteeringMessage(runId: string, message: string): Promise<void> {
    await this.steering.lpush(runSteeringKey(runId), message);
  }

  async close(): Promise<void> {
    await this.steering.quit().catch(() => {});
    await this.queue.close();
  }
  /**
   * Enqueues `episode:admit`. The deterministic jobId makes a repeat enqueue one job, so parallel
   * owner actions never flood the queue with admissions (REQ-video-002 M4, REQ-video-019).
   */
  async enqueueEpisodeAdmit(payload: { traceId?: string } = {}): Promise<void> {
    const { traceparent, tracestate } = injectTraceCarrier();
    await this.queue.add(
      EPISODE_ADMIT_JOB,
      {
        kind: EPISODE_ADMIT_JOB,
        traceId: payload.traceId,
        traceparent,
        tracestate,
      },
      {
        jobId: 'episode-admit',
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }
}
