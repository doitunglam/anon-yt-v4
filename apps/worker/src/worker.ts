import {
  AGENT_JOBS_QUEUE,
  ASSISTANT_TURN_JOB,
  AssistantTurnJobDataSchema,
  EPISODE_ADMIT_JOB,
  EPISODE_RESUME_JOB,
  EPISODE_RETRY_JOB,
  EPISODE_START_JOB,
  EPISODE_SWEEP_JOB,
  EpisodeJobDataSchema,
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  PlaybookMoveJobDataSchema,
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  SeriesPlanJobDataSchema,
} from '@aio/agent-events';
import {
  Command,
  GRAPH_VERSION,
  INTERRUPT,
  PLAYBOOK_MOVE_GRAPH_VERSION,
  SERIES_PLAN_GRAPH_VERSION,
  buildGraph,
  createPostgresCheckpointer,
  isInterrupted,
  type ApprovalRequest,
  type DomainAgentObserver,
  type ManagedPostgresCheckpointer,
} from '@aio/domain-agent';
import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  context,
  propagation,
  trace,
} from '@opentelemetry/api';
import { Queue, QueueEvents, Worker, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { z } from 'zod';
import { parseRedisConnection, type WorkerConfig } from './config.js';
import { RunControlListener } from './control-listener.js';
import { RunEventStore } from './event-store.js';
import { AssistantTurnStore } from './assistant-turn-store.js';
import {
  failAbandonedTurn as failAbandonedAssistantTurn,
  handleAssistantTurnJob,
} from './assistant-turn-handler.js';
import { executePlaybookMoveJob } from './playbook-move-handler.js';
import { PlaybookMoveStore } from './playbook-move-store.js';
import { executeSeriesPlanJob } from './series-plan-handler.js';
import { SeriesPlanStore } from './series-plan-store.js';
import { handleEpisodeAdmitJob } from './episode-admission.js';
import {
  failAbandonedEpisodeRun,
  handleEpisodeProductionJob,
} from './episode-production-handler.js';
import { handleEpisodeSweepJob } from './episode-sweeper.js';
import { createOrpcPlaybookPort } from './orpc-playbook-port.js';
import { createOrpcAssistantToolPort } from './orpc-assistant-tool-port.js';
import { getLogger } from './telemetry.js';

const tracer = trace.getTracer('@aio/worker');

const StartJobDataSchema = z.object({
  kind: z.literal('start').optional(),
  runId: z.string().min(1),
  prompt: z.string().min(1),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

const ResumeJobDataSchema = z.object({
  kind: z.literal('resume').optional(),
  runId: z.string().min(1),
  approved: z.boolean(),
  note: z.string().optional(),
  traceId: z.string().min(1).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
});

function extractParentContext(carrier: { traceparent?: string; tracestate?: string }) {
  if (!carrier.traceparent) {
    return ROOT_CONTEXT;
  }
  const headers: Record<string, string> = { traceparent: carrier.traceparent };
  if (carrier.tracestate) {
    headers.tracestate = carrier.tracestate;
  }
  return propagation.extract(ROOT_CONTEXT, headers);
}

export interface AgentWorkerHandle {
  worker: Worker;
  close(): Promise<void>;
}

/**
 * Worker options for the `series-plan` jobs: a stalled job is failed by BullMQ, never redelivered
 * (REQ-series-021 M4). The `failed` listener then closes the run via `failAbandonedRun`.
 * Returns lockRenewTime and stalledInterval so the worker can use them (REQ-series-021 M9).
 */
export function seriesPlanWorkerOptions(config: WorkerConfig): {
  concurrency: number;
  lockDuration: number;
  lockRenewTime: number;
  stalledInterval: number;
  maxStalledCount: number;
} {
  const lockRenewTime = Math.max(5000, Math.floor(config.lockDurationMs / 5));
  const stalledInterval = 60_000;
  // Validate that lockRenewTime < lockDuration / 2 (i.e., 2 * lockRenewTime <= lockDuration)
  if (2 * lockRenewTime > config.lockDurationMs) {
    throw new Error('lockRenewTime must be <= half of lockDuration');
  }
  return {
    concurrency: config.concurrency,
    lockDuration: config.lockDurationMs,
    lockRenewTime,
    stalledInterval,
    maxStalledCount: 0,
  };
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

export async function startAgentWorker(config: WorkerConfig): Promise<AgentWorkerHandle> {
  const managedCheckpointer: ManagedPostgresCheckpointer = createPostgresCheckpointer(
    config.databaseUrl,
    'langgraph',
  );
  await managedCheckpointer.setup();

  const appPool = new pg.Pool({ connectionString: config.databaseUrl });
  const eventStore = new RunEventStore(appPool, config.redisUrl);
  const seriesPlanStore = new SeriesPlanStore(appPool);
  const playbookMoveStore = new PlaybookMoveStore(appPool);
  // Every episode scene need reaches the Playbook through the API's own contract (design.md
  // decision 7): the worker never duplicates the matcher or the build enqueue.
  const episodePlaybookPort = createOrpcPlaybookPort(config.apiUrl);
  const controlListener = new RunControlListener(config.redisUrl);

  const logger = getLogger();

  const createObserver = (runId: string, traceId: string): DomainAgentObserver => ({
    onStep: async ({ node, detail }) => {
      await tracer.startActiveSpan(
        `graph.step.${node}`,
        {
          attributes: {
            'aio.run_id': runId,
            'aio.node': node,
          },
        },
        async (span) => {
          try {
            logger.info({ runId, node }, 'graph step');
            await eventStore.emit({
              type: 'step',
              runId,
              traceId,
              node,
              detail,
            });
            span.setStatus({ code: SpanStatusCode.OK });
          } finally {
            span.end();
          }
        },
      );
    },
    onToolCall: async ({ callId, toolName, argsSummary }) => {
      await tracer.startActiveSpan(
        `graph.tool.${toolName}`,
        {
          attributes: {
            'aio.run_id': runId,
            'aio.tool_name': toolName,
            'aio.call_id': callId,
          },
        },
        async (span) => {
          try {
            logger.info({ runId, toolName, callId }, 'tool call');
            await eventStore.emit({
              type: 'tool.call',
              runId,
              traceId,
              callId,
              toolName,
              argsSummary,
            });
            span.setStatus({ code: SpanStatusCode.OK });
          } finally {
            span.end();
          }
        },
      );
    },
    onToolResult: async ({ callId, toolName, ok, outputSummary }) => {
      logger.info({ runId, toolName, callId, ok }, 'tool result');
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

  const handleSeriesPlanJob = async (job: Job): Promise<void> => {
    const payload = SeriesPlanJobDataSchema.parse(job.data);
    const parentCtx = extractParentContext(payload);

    await context.with(parentCtx, () =>
      tracer.startActiveSpan(
        `worker.job.${payload.kind}`,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': AGENT_JOBS_QUEUE,
            'aio.run_id': payload.runId,
            'aio.series_id': payload.seriesId,
            'aio.worker_id': config.workerId,
            'aio.graph_version': SERIES_PLAN_GRAPH_VERSION,
            'aio.job_kind': payload.kind,
          },
        },
        async (span) => {
          const abortController = new AbortController();
          const unsubscribeCancel = await controlListener.subscribeCancel(
            payload.runId,
            (reason) => {
              abortController.abort(reason);
            },
          );

          try {
            if (payload.kind === SERIES_PLAN_START_JOB) {
              await eventStore.ensureRunRow(payload.runId, `series-plan:${payload.seriesId}`);
            }

            await executeSeriesPlanJob(payload, {
              checkpointer: managedCheckpointer.checkpointer,
              eventEmitter: eventStore,
              seriesStore: seriesPlanStore,
              workerId: config.workerId,
              signal: abortController.signal,
            });
            span.setStatus({ code: SpanStatusCode.OK });
          } catch (error) {
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: error instanceof Error ? error.message : String(error),
            });
            throw error;
          } finally {
            await unsubscribeCancel();
            span.end();
          }
        },
      ),
    );
  };

  const handlePlaybookMoveJob = async (job: Job): Promise<void> => {
    const payload = PlaybookMoveJobDataSchema.parse(job.data);
    const parentCtx = extractParentContext(payload);

    await context.with(parentCtx, () =>
      tracer.startActiveSpan(
        `worker.job.${payload.kind}`,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': AGENT_JOBS_QUEUE,
            'aio.run_id': payload.runId,
            'aio.move_id': payload.moveId,
            'aio.move_version_id': payload.versionId,
            'aio.worker_id': config.workerId,
            'aio.graph_version': PLAYBOOK_MOVE_GRAPH_VERSION,
            'aio.job_kind': payload.kind,
          },
        },
        async (span) => {
          const abortController = new AbortController();
          const unsubscribeCancel = await controlListener.subscribeCancel(
            payload.runId,
            (reason) => {
              abortController.abort(reason);
            },
          );

          try {
            if (payload.kind === PLAYBOOK_MOVE_START_JOB) {
              await eventStore.ensureRunRow(
                payload.runId,
                `playbook-move:${payload.key}:v${payload.versionNumber}`,
              );
            }

            await executePlaybookMoveJob(payload, {
              checkpointer: managedCheckpointer.checkpointer,
              eventEmitter: eventStore,
              moveStore: playbookMoveStore,
              tracer,
              workerId: config.workerId,
              signal: abortController.signal,
              stepDelayMs: config.stepDelayMs,
            });
            span.setStatus({ code: SpanStatusCode.OK });
          } catch (error) {
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: error instanceof Error ? error.message : String(error),
            });
            throw error;
          } finally {
            await unsubscribeCancel();
            span.end();
          }
        },
      ),
    );
  };

  const enqueueAdmit = async (): Promise<void> => {
    await jobQueue.add(
      EPISODE_ADMIT_JOB,
      { kind: EPISODE_ADMIT_JOB },
      { jobId: 'episode-admit', removeOnComplete: true, removeOnFail: true },
    );
  };

  const handleEpisodeJob = async (job: Job): Promise<void> => {
    const payload = EpisodeJobDataSchema.parse(job.data);
    const spanName = `worker.job.${payload.kind}`;
    const parentCtx = extractParentContext(
      payload as { traceparent?: string; tracestate?: string },
    );

    await context.with(parentCtx, () =>
      tracer.startActiveSpan(
        spanName,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': AGENT_JOBS_QUEUE,
            'aio.job_kind': payload.kind,
            'aio.worker_id': config.workerId,
          },
        },
        async (span) => {
          try {
            if (payload.kind === EPISODE_ADMIT_JOB) {
              await handleEpisodeAdmitJob({ pool: appPool, enqueueJob: enqueueEpisodeJob });
              return;
            }
            if (payload.kind === EPISODE_SWEEP_JOB) {
              await handleEpisodeSweepJob({
                pool: appPool,
                enqueueJob: enqueueEpisodeJob,
                enqueueAdmit: () => enqueueAdmit(),
                publishEvent: (event) => eventStore.publish(event),
                hasLiveJob: async (runId) => {
                  const counts = await jobQueue.getJobCounts('waiting', 'active', 'delayed');
                  void counts;
                  const jobs = await jobQueue.getJobs(['waiting', 'active', 'delayed']);
                  return jobs.some(
                    (j) =>
                      j !== undefined &&
                      (j.data as { runId?: string } | undefined)?.runId === runId,
                  );
                },
              });
              return;
            }

            const abortController = new AbortController();
            const unsubscribeCancel = await controlListener.subscribeCancel(
              payload.runId,
              (reason) => abortController.abort(reason),
            );
            try {
              await handleEpisodeProductionJob(
                {
                  pool: appPool,
                  checkpointer: managedCheckpointer.checkpointer,
                  tracer,
                  workerId: config.workerId,
                  signal: abortController.signal,
                  stepDelayMs: config.stepDelayMs,
                  mediaDir: config.mediaDir,
                  playbookPort: episodePlaybookPort,
                  outsidePollMs: config.episodeOutsidePollMs,
                  publishEvent: (event) => eventStore.publish(event),
                  enqueueJob: enqueueEpisodeJob,
                  enqueueAdmit: () => enqueueAdmit(),
                },
                payload as unknown as Record<string, unknown>,
              );
              span.setStatus({ code: SpanStatusCode.OK });
            } finally {
              await unsubscribeCancel();
            }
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
      ),
    );
  };

  /**
   * Deterministic episode job ids (design.md decision 15): `${runId}-episode-start`,
   * `${runId}-episode-resume-${step}`, `${runId}-episode-outside-${n}`,
   * `${runId}-episode-retry-${retryCount}`. A delayed outside recheck keeps its turn number so
   * repeated polls never collapse into one job.
   */
  const enqueueEpisodeJob = async (
    name: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    const runId = typeof payload.runId === 'string' ? payload.runId : 'episode';
    const delay =
      name === EPISODE_RESUME_JOB && payload.recheck === true ? config.episodeOutsidePollMs : 0;
    const suffix =
      name === EPISODE_START_JOB
        ? `episode-start`
        : name === EPISODE_RESUME_JOB
          ? payload.recheck === true
            ? `episode-outside-${String(payload.outsideCount ?? 1)}`
            : `episode-resume-${String(payload.step ?? 'gate')}`
          : name === EPISODE_RETRY_JOB
            ? `episode-retry-${String(payload.retryCount ?? 1)}`
            : `episode-${name}`;
    await jobQueue.add(name, payload, {
      jobId: `${runId}-${suffix}`,
      removeOnComplete: true,
      ...(delay > 0 ? { delay } : {}),
    });
  };

  const assistantTurnStore = new AssistantTurnStore(appPool, (event) => eventStore.publish(event));
  // Every assistant tool executes inside the API's action catalogue through this typed client
  // (design.md → `OrpcAssistantToolPort`): the worker holds a Propose action and runs a YOLO action
  // through the same application services the owner's UI calls, never a repository of its own.
  const assistantToolPort = createOrpcAssistantToolPort(config.apiUrl);

  const handleAssistantJob = async (job: Job): Promise<void> => {
    const payload = AssistantTurnJobDataSchema.parse(job.data);
    const abortController = new AbortController();
    const unsubscribeCancel = await controlListener.subscribeCancel(payload.runId, (reason) =>
      abortController.abort(reason),
    );
    try {
      await handleAssistantTurnJob(
        {
          store: assistantTurnStore,
          // One executor per turn: every tool call carries this turn's ids, mode and proposal, so
          // a Propose hold lands on its own proposal and a YOLO write its own context (M3).
          executeTool: (call, context) => assistantToolPort.forTurn(context)(call),
          spanSink: (span) => {
            void tracer.startActiveSpan(span.name, { attributes: span.attributes }, (s) => s.end());
          },
          abortSignal: abortController.signal,
        },
        {
          data: {
            runId: payload.runId,
            turnId: payload.turnId,
            threadId: payload.threadId,
            mode: payload.mode,
            message: payload.message,
            ...(payload.proposalId ? { proposalId: payload.proposalId } : {}),
            ...(payload.traceId ? { traceId: payload.traceId } : {}),
          },
        },
      );
    } finally {
      await unsubscribeCancel();
    }
  };

  const processJob = async (job: Job): Promise<void> => {
    const rawKind =
      typeof job.data === 'object' && job.data !== null && 'kind' in job.data
        ? (job.data as { kind?: unknown }).kind
        : undefined;

    if (rawKind === ASSISTANT_TURN_JOB || job.name === ASSISTANT_TURN_JOB) {
      await handleAssistantJob(job);
      return;
    }

    if (
      rawKind === PLAYBOOK_MOVE_START_JOB ||
      rawKind === PLAYBOOK_MOVE_RESUME_JOB ||
      rawKind === PLAYBOOK_MOVE_RETRY_JOB ||
      job.name === PLAYBOOK_MOVE_START_JOB ||
      job.name === PLAYBOOK_MOVE_RESUME_JOB ||
      job.name === PLAYBOOK_MOVE_RETRY_JOB
    ) {
      await handlePlaybookMoveJob(job);
      return;
    }

    if (
      rawKind === EPISODE_ADMIT_JOB ||
      rawKind === EPISODE_START_JOB ||
      rawKind === EPISODE_RESUME_JOB ||
      rawKind === EPISODE_RETRY_JOB ||
      rawKind === EPISODE_SWEEP_JOB ||
      job.name === EPISODE_ADMIT_JOB ||
      job.name === EPISODE_START_JOB ||
      job.name === EPISODE_RESUME_JOB ||
      job.name === EPISODE_RETRY_JOB ||
      job.name === EPISODE_SWEEP_JOB
    ) {
      await handleEpisodeJob(job);
      return;
    }

    if (
      rawKind === SERIES_PLAN_START_JOB ||
      rawKind === SERIES_PLAN_RESUME_JOB ||
      rawKind === SERIES_PLAN_RETRY_JOB ||
      job.name === SERIES_PLAN_START_JOB ||
      job.name === SERIES_PLAN_RESUME_JOB ||
      job.name === SERIES_PLAN_RETRY_JOB
    ) {
      await handleSeriesPlanJob(job);
      return;
    }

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
    const parentCtx = extractParentContext(payload);

    await context.with(parentCtx, () =>
      tracer.startActiveSpan(
        'worker.job.start',
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': AGENT_JOBS_QUEUE,
            'aio.run_id': runId,
            'aio.worker_id': config.workerId,
            'aio.graph_version': GRAPH_VERSION,
            'aio.prompt_length': prompt.length,
          },
        },
        async (span) => {
          await eventStore.ensureRunRow(runId, prompt);
          const activeTraceId = span.spanContext().traceId;
          const traceId =
            payload.traceId ??
            (activeTraceId && !/^0+$/.test(activeTraceId) ? activeTraceId : undefined) ??
            (await eventStore.findLatestTraceId(runId)) ??
            randomUUID();

          const abortController = new AbortController();
          let cancelReason = 'Cancelled via control channel';
          const unsubscribeCancel = await controlListener.subscribeCancel(runId, (reason) => {
            cancelReason = reason;
            abortController.abort(reason);
          });

          try {
            logger.info({ runId, workerId: config.workerId }, 'starting agent run');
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

            const result = await tracer.startActiveSpan(
              'worker.graph.invoke',
              {
                attributes: {
                  'aio.run_id': runId,
                  'aio.graph_version': GRAPH_VERSION,
                },
              },
              async (graphSpan) => {
                try {
                  const res = await graph.invoke(
                    { prompt },
                    {
                      configurable: { thread_id: runId },
                      signal: abortController.signal,
                    },
                  );
                  graphSpan.setStatus({ code: SpanStatusCode.OK });
                  return res;
                } catch (err) {
                  graphSpan.setStatus({
                    code: SpanStatusCode.ERROR,
                    message: err instanceof Error ? err.message : String(err),
                  });
                  throw err;
                } finally {
                  graphSpan.end();
                }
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
              logger.info(
                { runId, status: 'awaiting_approval', graphVersion: GRAPH_VERSION },
                'agent run paused for approval',
              );
              span.setStatus({ code: SpanStatusCode.OK });
              return;
            }

            await eventStore.emit({
              type: 'completed',
              runId,
              traceId,
              output: result.finalOutput,
            });
            logger.info({ runId, status: 'completed' }, 'agent run completed');
            span.setStatus({ code: SpanStatusCode.OK });
          } catch (error) {
            if (isAbortError(error, abortController.signal)) {
              await eventStore.emit({
                type: 'cancelled',
                runId,
                traceId,
                reason: cancelReason,
              });
              logger.info({ runId, status: 'cancelled' }, 'agent run cancelled');
              span.setStatus({ code: SpanStatusCode.OK });
              return;
            }

            const message = error instanceof Error ? error.message : String(error);
            await eventStore.emit({
              type: 'failed',
              runId,
              traceId,
              error: message,
            });
            logger.error({ runId, status: 'failed', error: message }, 'agent run failed');
            span.setStatus({ code: SpanStatusCode.ERROR, message });
            throw error;
          } finally {
            await unsubscribeCancel();
            span.end();
          }
        },
      ),
    );
  };

  const handleResumeJob = async (job: Job): Promise<void> => {
    const payload = ResumeJobDataSchema.parse(job.data);
    const { runId, approved, note } = payload;
    const parentCtx = extractParentContext(payload);

    await context.with(parentCtx, () =>
      tracer.startActiveSpan(
        'worker.job.resume',
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': AGENT_JOBS_QUEUE,
            'aio.run_id': runId,
            'aio.worker_id': config.workerId,
            'aio.approved': approved,
          },
        },
        async (span) => {
          const activeTraceId = span.spanContext().traceId;
          const traceId =
            payload.traceId ??
            (activeTraceId && !/^0+$/.test(activeTraceId) ? activeTraceId : undefined) ??
            (await eventStore.findLatestTraceId(runId)) ??
            randomUUID();

          const abortController = new AbortController();
          let cancelReason = 'Cancelled via control channel';
          const unsubscribeCancel = await controlListener.subscribeCancel(runId, (reason) => {
            cancelReason = reason;
            abortController.abort(reason);
          });

          try {
            logger.info({ runId, approved }, 'resuming agent run');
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

            const result = await tracer.startActiveSpan(
              'worker.graph.resume',
              {
                attributes: {
                  'aio.run_id': runId,
                  'aio.approved': approved,
                },
              },
              async (graphSpan) => {
                try {
                  const res = await graph.invoke(new Command({ resume: { approved, note } }), {
                    configurable: { thread_id: runId },
                    signal: abortController.signal,
                  });
                  graphSpan.setStatus({ code: SpanStatusCode.OK });
                  return res;
                } catch (err) {
                  graphSpan.setStatus({
                    code: SpanStatusCode.ERROR,
                    message: err instanceof Error ? err.message : String(err),
                  });
                  throw err;
                } finally {
                  graphSpan.end();
                }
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
              logger.info({ runId, status: 'awaiting_approval' }, 'agent run awaiting approval');
              span.setStatus({ code: SpanStatusCode.OK });
              return;
            }

            if (result.outcome === 'rejected') {
              await eventStore.emit({
                type: 'cancelled',
                runId,
                traceId,
                reason: note ?? 'Rejected at approval gate',
              });
              logger.info({ runId, status: 'cancelled' }, 'agent run rejected at approval gate');
              span.setStatus({ code: SpanStatusCode.OK });
              return;
            }

            await eventStore.emit({
              type: 'completed',
              runId,
              traceId,
              output: result.finalOutput,
            });
            logger.info({ runId, status: 'completed' }, 'agent run completed');
            span.setStatus({ code: SpanStatusCode.OK });
          } catch (error) {
            if (isAbortError(error, abortController.signal)) {
              await eventStore.emit({
                type: 'cancelled',
                runId,
                traceId,
                reason: cancelReason,
              });
              logger.info({ runId, status: 'cancelled' }, 'agent run cancelled');
              span.setStatus({ code: SpanStatusCode.OK });
              return;
            }

            const message = error instanceof Error ? error.message : String(error);
            await eventStore.emit({
              type: 'failed',
              runId,
              traceId,
              error: message,
            });
            logger.error({ runId, status: 'failed', error: message }, 'agent run failed');
            span.setStatus({ code: SpanStatusCode.ERROR, message });
            throw error;
          } finally {
            await unsubscribeCancel();
            span.end();
          }
        },
      ),
    );
  };

  const workerOptions = seriesPlanWorkerOptions(config);

  const worker = new Worker(AGENT_JOBS_QUEUE, processJob, {
    connection: parseRedisConnection(config.redisUrl),
    prefix: config.queuePrefix,
    concurrency: workerOptions.concurrency,
    lockDuration: workerOptions.lockDuration,
    lockRenewTime: workerOptions.lockRenewTime,
    stalledInterval: workerOptions.stalledInterval,
    maxStalledCount: workerOptions.maxStalledCount,
  });

  /**
   * Closes the run of a job BullMQ ended `failed` (thrown or stalled) for both job families
   * (REQ-series-021 M4, M5; REQ-playbook-020 M2).
   */
  const failAbandoned = async (job: Job | undefined, error: Error): Promise<void> => {
    if (!job) return;
    const data = job.data as { kind?: unknown } | null;
    const kind = data?.kind;
    if (
      kind !== SERIES_PLAN_START_JOB &&
      kind !== SERIES_PLAN_RESUME_JOB &&
      kind !== SERIES_PLAN_RETRY_JOB &&
      kind !== PLAYBOOK_MOVE_START_JOB &&
      kind !== PLAYBOOK_MOVE_RESUME_JOB &&
      kind !== PLAYBOOK_MOVE_RETRY_JOB &&
      kind !== EPISODE_START_JOB &&
      kind !== EPISODE_RESUME_JOB &&
      kind !== EPISODE_RETRY_JOB &&
      kind !== ASSISTANT_TURN_JOB
    ) {
      return;
    }
    try {
      if (kind === ASSISTANT_TURN_JOB) {
        const parsed = AssistantTurnJobDataSchema.parse(job.data);
        await failAbandonedAssistantTurn(
          {
            store: assistantTurnStore,
            publishEvent: (event) => eventStore.publish(event as never),
          },
          { turnId: parsed.turnId, runId: parsed.runId },
          error.message,
        );
        return;
      }
      if (
        kind === PLAYBOOK_MOVE_START_JOB ||
        kind === PLAYBOOK_MOVE_RESUME_JOB ||
        kind === PLAYBOOK_MOVE_RETRY_JOB
      ) {
        const parsed = PlaybookMoveJobDataSchema.parse(job.data);
        const event = await playbookMoveStore.failAbandonedRun({
          versionId: parsed.versionId,
          runId: parsed.runId,
          reason: error.message,
        });
        if (event) await eventStore.publish(event);
        return;
      }
      if (kind === EPISODE_START_JOB || kind === EPISODE_RESUME_JOB || kind === EPISODE_RETRY_JOB) {
        const parsed = EpisodeJobDataSchema.parse(job.data);
        if ('episodeId' in parsed && 'runId' in parsed) {
          await failAbandonedEpisodeRun(
            {
              pool: appPool,
              enqueueAdmit: () => enqueueAdmit(),
              publishEvent: (event) => eventStore.publish(event),
            },
            { episodeId: parsed.episodeId, runId: parsed.runId },
            error.message,
          );
        }
        return;
      }
      const parsed = SeriesPlanJobDataSchema.parse(job.data);
      const event = await seriesPlanStore.failAbandonedRun({
        seriesId: parsed.seriesId,
        runId: parsed.runId,
        jobKind: parsed.kind,
        failedTask: parsed.kind === SERIES_PLAN_RETRY_JOB ? parsed.failedTask : undefined,
        error: error.message,
      });
      if (event) await eventStore.publish(event);
    } catch (failure) {
      logger.error(
        { error: failure instanceof Error ? failure.message : String(failure) },
        'could not close the run of a failed job',
      );
    }
  };

  // BullMQ delivery is at-least-once and a stalled job is failed by QueueEvents, not thrown by
  // the worker's processor, so both paths close an abandoned run (REQ-series-021 M4).
  const jobQueue = new Queue(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
    prefix: config.queuePrefix,
  });
  const queueEvents = new QueueEvents(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
    prefix: config.queuePrefix,
  });
  queueEvents.on('failed', ({ jobId, failedReason }) => {
    void (async () => {
      const job = await jobQueue.getJob(jobId).catch(() => undefined);
      await failAbandoned(job, new Error(failedReason));
    })();
  });

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id ?? 'unknown', jobName: job?.name ?? 'unknown', error: err.message },
      'bullmq job failed',
    );
    void failAbandoned(job, err);
  });

  worker.on('error', (err) => {
    logger.error({ error: err.message }, 'bullmq worker error');
  });

  await worker.waitUntilReady();
  logger.info(
    {
      workerId: config.workerId,
      queue: AGENT_JOBS_QUEUE,
      graphVersion: GRAPH_VERSION,
      stepDelayMs: config.stepDelayMs,
      lockDurationMs: config.lockDurationMs,
    },
    'worker ready',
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
        queueEvents.close(),
        jobQueue.close(),
        eventStore.close(),
        appPool.end(),
        managedCheckpointer.close(),
      ]);
      console.log(`[worker] closed workerId=${config.workerId}`);
    },
  };
}
