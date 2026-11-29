import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { Queue } from 'bullmq';
import type {
  JobQueue,
  ResumeJobPayload,
  StartJobPayload,
} from '../../domain/ports.js';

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
    await this.queue.add(
      'start',
      {
        kind: 'start',
        runId: payload.runId,
        prompt: payload.prompt,
        traceId: payload.traceId,
      },
      {
        jobId: `${payload.runId}-start`,
      },
    );
  }

  async enqueueResume(payload: ResumeJobPayload): Promise<void> {
    await this.queue.add('resume', {
      kind: 'resume',
      runId: payload.runId,
      approved: payload.approved,
      note: payload.note,
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
