import type { AgentState, DomainAgentObserver } from '@aio/domain-agent';
import type { AgentEventInput } from './event-store.js';

/** The Pino calls the worker makes (Pino's `Logger` is structurally compatible). */
export interface RunJobLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn?(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

/** The `RunEventStore` calls a job run makes. */
export interface RunJobEventStore {
  ensureRunRow(runId: string, prompt: string): Promise<void>;
  findRunKind?(runId: string): Promise<string | null>;
  findLatestTraceId(runId: string): Promise<string | null>;
  emit(input: AgentEventInput): Promise<unknown>;
}

/** The `RunControlListener` call a job run makes. */
export interface RunJobControlListener {
  subscribeCancel(runId: string, onCancel: (reason: string) => void): Promise<() => Promise<void>>;
}

/** A compiled agent graph narrowed to the single call the runner makes. */
export interface WorkerRunGraph {
  invoke(
    input: unknown,
    config: { configurable: { thread_id: string }; signal: AbortSignal },
  ): Promise<AgentState>;
}

/** Everything a job run needs from the process, so the unit tests can pass doubles. */
export interface RunJobDeps {
  eventStore: RunJobEventStore;
  controlListener: RunJobControlListener;
  graphFactory(observer: DomainAgentObserver, stepDelayMs: number): WorkerRunGraph;
  workerId: string;
  stepDelayMs: number;
  logger: RunJobLogger;
}
