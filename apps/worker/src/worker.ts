import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import {
  Command,
  GRAPH_VERSION,
  INTERRUPT,
  buildGraph,
  createPostgresCheckpointer,
  isInterrupted,
  type ApprovalRequest,
  type DomainAgentObserver,
  type ManagedPostgresCheckpointer,
} from '@aio/domain-agent';
import { Worker, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { z } from 'zod';
import { parseRedisConnection, type WorkerConfig } from './config.js';
import { RunControlListener } from './control-listener.js';
import { RunEventStore } from './event-store.js';

const StartJobDataSchema = z.object({
  kind: z.literal('start').optional(),
  runId: z.string().min(1),
  prompt: z.string().min(1),
  traceId: z.string().min(1).optional(),
});

const ResumeJobDataSchema = z.object({
  kind: z.literal('resume').optional(),
  runId: z.string().min(1),
  approved: z.boolean(),
  note: z.string().optional(),
  traceId: z.string().min(1).optional(),
});

export interface AgentWorkerHandle {
  worker: Worker;
  close(): Promise<void>;
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }
  return false;
}

export async function startAgentWorker(
  config: WorkerConfig,
): Promise<AgentWorkerHandle> {
  const managedCheckpointer: ManagedPostgresCheckpointer =
    createPostgresCheckpointer(config.databaseUrl, 'langgraph');
  await managedCheckpointer.setup();

  const appPool = new pg.Pool({ connectionString: config.databaseUrl });
  const eventStore = new RunEventStore(appPool, config.redisUrl);
  const controlListener = new RunControlListener(config.redisUrl);

  const createObserver = (
    runId: string,
    traceId: string,
  ): DomainAgentObserver => ({
    onStep: async ({ node, detail }) => {
      await eventStore.emit({
        type: 'step',
        runId,
        traceId,
        node,
        detail,
      });
    },
    onToolCall: async ({ callId, toolName, argsSummary }) => {
      await eventStore.emit({
        type: 'tool.call',
        runId,
        traceId,
        callId,
        toolName,
        argsSummary,
      });
    },
    onToolResult: async ({ callId, toolName, ok, outputSummary }) => {
      await eventStore.emit({
        type: 'tool.result',
        runId,
        traceId,
        callId,
        toolName,
        ok,
        outputSummary,
      });
    },
    onMessageDelta: async ({ delta }) => {
      await eventStore.emit({
        type: 'message.delta',
        runId,
        traceId,
        delta,
      });
    },
  });

  const processJob = async (job: Job): Promise<void> => {
    const rawKind =
      typeof job.data === 'object' && job.data !== null && 'kind' in job.data
        ? (job.data as { kind?: unknown }).kind
        : undefined;
    const isResume = job.name === 'resume' || rawKind === 'resume';

    if (isResume) {
      await handleResumeJob(job);
      return;
    }

    await handleStartJob(job);
  };

  const handleStartJob = async (job: Job): Promise<void> => {
    const payload = StartJobDataSchema.parse(job.data);
    const { runId, prompt } = payload;

    await eventStore.ensureRunRow(runId, prompt);
    const traceId =
      payload.traceId ??
      (await eventStore.findLatestTraceId(runId)) ??
      randomUUID();

    const abortController = new AbortController();
    let cancelReason = 'Cancelled via control channel';
    const unsubscribeCancel = await controlListener.subscribeCancel(
      runId,
      (reason) => {
        cancelReason = reason;
        abortController.abort(reason);
      },
    );

    try {
      await eventStore.emit({
        type: 'running',
        runId,
        traceId,
        workerId: config.workerId,
      });

      const graph = buildGraph(managedCheckpointer.checkpointer, {
        observer: createObserver(runId, traceId),
        stepDelayMs: config.stepDelayMs,
      });

      const result = await graph.invoke(
        { prompt },
        {
          configurable: { thread_id: runId },
          signal: abortController.signal,
        },
      );

      if (isInterrupted(result)) {
        const interrupts = result[INTERRUPT] as Array<{
          value?: ApprovalRequest;
        }>;
        const req = interrupts[0]?.value;
        await eventStore.emit({
          type: 'awaiting_approval',
          runId,
          traceId,
          prompt: req?.prompt ?? 'Approval required to continue',
          interruptId: req?.interruptId,
        });
        console.log(
          `[worker] runId=${runId} status=awaiting_approval graphVersion=${GRAPH_VERSION}`,
        );
        return;
      }

      await eventStore.emit({
        type: 'completed',
        runId,
        traceId,
        output: result.finalOutput,
      });
      console.log(`[worker] runId=${runId} status=completed`);
    } catch (error) {
      if (isAbortError(error, abortController.signal)) {
        await eventStore.emit({
          type: 'cancelled',
          runId,
          traceId,
          reason: cancelReason,
        });
        console.log(`[worker] runId=${runId} status=cancelled`);
        return;
      }

      const message = error instanceof Error ? error.message : String(error);
      await eventStore.emit({
        type: 'failed',
        runId,
        traceId,
        error: message,
      });
      console.error(`[worker] runId=${runId} status=failed error=${message}`);
      throw error;
    } finally {
      await unsubscribeCancel();
    }
  };

  const handleResumeJob = async (job: Job): Promise<void> => {
    const payload = ResumeJobDataSchema.parse(job.data);
    const { runId, approved, note } = payload;

    const traceId =
      payload.traceId ??
      (await eventStore.findLatestTraceId(runId)) ??
      randomUUID();

    const abortController = new AbortController();
    let cancelReason = 'Cancelled via control channel';
    const unsubscribeCancel = await controlListener.subscribeCancel(
      runId,
      (reason) => {
        cancelReason = reason;
        abortController.abort(reason);
      },
    );

    try {
      await eventStore.emit({
        type: 'resumed',
        runId,
        traceId,
        approved,
        note,
      });

      const graph = buildGraph(managedCheckpointer.checkpointer, {
        observer: createObserver(runId, traceId),
        stepDelayMs: config.stepDelayMs,
      });

      const result = await graph.invoke(
        new Command({ resume: { approved, note } }),
        {
          configurable: { thread_id: runId },
          signal: abortController.signal,
        },
      );

      if (isInterrupted(result)) {
        const interrupts = result[INTERRUPT] as Array<{
          value?: ApprovalRequest;
        }>;
        const req = interrupts[0]?.value;
        await eventStore.emit({
          type: 'awaiting_approval',
          runId,
          traceId,
          prompt: req?.prompt ?? 'Approval required to continue',
          interruptId: req?.interruptId,
        });
        console.log(`[worker] runId=${runId} status=awaiting_approval`);
        return;
      }

      if (result.outcome === 'rejected') {
        await eventStore.emit({
          type: 'cancelled',
          runId,
          traceId,
          reason: note ?? 'Rejected at approval gate',
        });
        console.log(`[worker] runId=${runId} status=cancelled (rejected)`);
        return;
      }

      await eventStore.emit({
        type: 'completed',
        runId,
        traceId,
        output: result.finalOutput,
      });
      console.log(`[worker] runId=${runId} status=completed`);
    } catch (error) {
      if (isAbortError(error, abortController.signal)) {
        await eventStore.emit({
          type: 'cancelled',
          runId,
          traceId,
          reason: cancelReason,
        });
        console.log(`[worker] runId=${runId} status=cancelled`);
        return;
      }

      const message = error instanceof Error ? error.message : String(error);
      await eventStore.emit({
        type: 'failed',
        runId,
        traceId,
        error: message,
      });
      console.error(`[worker] runId=${runId} status=failed error=${message}`);
      throw error;
    } finally {
      await unsubscribeCancel();
    }
  };

  const lockRenewTime = Math.max(
    5_000,
    Math.floor(config.lockDurationMs / 5),
  );

  const worker = new Worker(AGENT_JOBS_QUEUE, processJob, {
    connection: parseRedisConnection(config.redisUrl),
    concurrency: config.concurrency,
    lockDuration: config.lockDurationMs,
    lockRenewTime,
    stalledInterval: 60_000,
  });

  worker.on('failed', (job, err) => {
    console.error(
      `[worker] job failed id=${job?.id ?? 'unknown'} name=${job?.name ?? 'unknown'} error=${err.message}`,
    );
  });

  worker.on('error', (err) => {
    console.error(`[worker] bullmq error: ${err.message}`);
  });

  await worker.waitUntilReady();
  console.log(
    `[worker] ready workerId=${config.workerId} queue=${AGENT_JOBS_QUEUE} graphVersion=${GRAPH_VERSION} stepDelayMs=${config.stepDelayMs} lockDurationMs=${config.lockDurationMs}`,
  );

  let closed = false;
  return {
    worker,
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      console.log(`[worker] shutting down workerId=${config.workerId}...`);
      // Graceful close: stops taking new jobs and waits for active step/job to finish & persist checkpoint
      await worker.close();
      await Promise.allSettled([
        controlListener.close(),
        eventStore.close(),
        appPool.end(),
        managedCheckpointer.close(),
      ]);
      console.log(`[worker] closed workerId=${config.workerId}`);
    },
  };
}
