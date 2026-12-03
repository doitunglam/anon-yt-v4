import type { DomainAgentObserver } from '@aio/domain-agent';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { AgentEventInput } from './event-store.js';

const tracer = trace.getTracer('@aio/worker');

/** The Pino calls the worker makes (Pino's `Logger` is structurally compatible). */
export interface RunJobLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

/** The `RunEventStore` calls a job run makes. */
export interface RunJobEventStore {
  ensureRunRow(runId: string, prompt: string): Promise<void>;
  findLatestTraceId(runId: string): Promise<string | null>;
  emit(input: AgentEventInput): Promise<unknown>;
}

/** The `RunControlListener` call a job run makes. */
export interface RunJobControlListener {
  subscribeCancel(runId: string, onCancel: (reason: string) => void): Promise<() => Promise<void>>;
}

/**
 * Turns graph activity into `run_events` rows and spans. It reads only IDs, node
 * names, sizes and summaries — never prompt or tool output text (AGENTS.md PII rule).
 */
export function createObserver(
  eventStore: RunJobEventStore,
  logger: RunJobLogger,
  runId: string,
  traceId: string,
): DomainAgentObserver {
  return {
    onStep: async ({ node, detail }) => {
      await tracer.startActiveSpan(
        `graph.step.${node}`,
        { attributes: { 'aio.run_id': runId, 'aio.node': node } },
        async (span) => {
          try {
            logger.info({ runId, node }, 'graph step');
            await eventStore.emit({ type: 'step', runId, traceId, node, detail });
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
      await eventStore.emit({ type: 'message.delta', runId, traceId, delta });
    },
  };
}
