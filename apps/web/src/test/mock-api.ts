import { vi } from 'vitest';
import type {
  AgentEvent,
  ApproveJobInput,
  CancelJobInput,
  CreateJobInput,
  CreateJobOutput,
  GetJobInput,
  HealthStatus,
  Job,
  JobEventsInput,
  OkOutput,
} from '@aio/contract';
import type { ApiClient } from '../shared/api';

export interface ControlledEventStream {
  iterable: AsyncIterable<AgentEvent>;
  push: (event: AgentEvent) => void;
  finish: () => void;
  fail: (error: Error) => void;
}

export function createControlledEventStream(): ControlledEventStream {
  const queue: AgentEvent[] = [];
  let done = false;
  let failure: Error | null = null;
  let waiting: {
    resolve: (result: IteratorResult<AgentEvent>) => void;
    reject: (reason: unknown) => void;
  } | null = null;

  const iterable: AsyncIterable<AgentEvent> = {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<AgentEvent>> {
          if (queue.length > 0) {
            const value = queue.shift()!;
            return Promise.resolve({ value, done: false });
          }
          if (failure) {
            const err = failure;
            failure = null;
            return Promise.reject(err);
          }
          if (done) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise((resolve, reject) => {
            waiting = { resolve, reject };
          });
        },
        return(): Promise<IteratorResult<AgentEvent>> {
          done = true;
          if (waiting) {
            const w = waiting;
            waiting = null;
            w.resolve({ value: undefined, done: true });
          }
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };

  return {
    iterable,
    push(event: AgentEvent) {
      if (done) return;
      if (waiting) {
        const w = waiting;
        waiting = null;
        w.resolve({ value: event, done: false });
      } else {
        queue.push(event);
      }
    },
    finish() {
      done = true;
      if (waiting) {
        const w = waiting;
        waiting = null;
        w.resolve({ value: undefined, done: true });
      }
    },
    fail(error: Error) {
      if (waiting) {
        const w = waiting;
        waiting = null;
        w.reject(error);
      } else {
        failure = error;
      }
    },
  };
}

export function createMockApiClient(overrides: {
  healthGet?: () => Promise<HealthStatus>;
  jobsCreate?: (input: CreateJobInput) => Promise<CreateJobOutput>;
  jobsGet?: (input: GetJobInput) => Promise<Job>;
  jobsList?: () => Promise<Job[]>;
  jobsEvents?: (
    input: JobEventsInput,
    options?: { signal?: AbortSignal },
  ) => Promise<AsyncIterable<AgentEvent>>;
  jobsApprove?: (input: ApproveJobInput) => Promise<OkOutput>;
  jobsCancel?: (input: CancelJobInput) => Promise<OkOutput>;
} = {}) {
  const healthGet = vi.fn(
    overrides.healthGet ?? (async () => ({ status: 'ok' as const, version: '0.0.1' })),
  );
  const jobsCreate = vi.fn(
    overrides.jobsCreate ?? (async (_input: CreateJobInput) => ({ runId: 'run-new-1' })),
  );
  const jobsGet = vi.fn(
    overrides.jobsGet ??
      (async (input: GetJobInput): Promise<Job> => ({
        runId: input.runId,
        status: 'running',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      })),
  );
  const jobsList = vi.fn(overrides.jobsList ?? (async (): Promise<Job[]> => []));
  const jobsEvents = vi.fn(
    overrides.jobsEvents ??
      (async (_input: JobEventsInput): Promise<AsyncIterable<AgentEvent>> => {
        const stream = createControlledEventStream();
        stream.finish();
        return stream.iterable;
      }),
  );
  const jobsApprove = vi.fn(
    overrides.jobsApprove ?? (async (_input: ApproveJobInput) => ({ ok: true })),
  );
  const jobsCancel = vi.fn(
    overrides.jobsCancel ?? (async (_input: CancelJobInput) => ({ ok: true })),
  );

  const client = {
    health: {
      get: healthGet,
    },
    jobs: {
      create: jobsCreate,
      get: jobsGet,
      list: jobsList,
      events: jobsEvents,
      approve: jobsApprove,
      cancel: jobsCancel,
    },
  } as unknown as ApiClient;

  return {
    client,
    spies: {
      healthGet,
      jobsCreate,
      jobsGet,
      jobsList,
      jobsEvents,
      jobsApprove,
      jobsCancel,
    },
  };
}
