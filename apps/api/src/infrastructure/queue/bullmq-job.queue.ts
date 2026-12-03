import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import {
  SpanKind,
  SpanStatusCode,
  context,
  propagation,
  trace,
} from '@opentelemetry/api';
import { Queue } from 'bullmq';
import type {
  JobQueue,
  ResumeJobPayload,
  StartJobPayload,
} from '../../domain/ports.js';
import { getLogger } from '../../telemetry.js';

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

export class BullMqJobQueue implements JobQueue {
  private readonly queue: Queue;

  constructor(redisUrl: string) {
    this.queue = new Queue(AGENT_JOBS_QUEUE, {
      connection: parseRedisConnection(redisUrl),
    });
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

  async close(): Promise<void> {
    await this.queue.close();
  }
}
