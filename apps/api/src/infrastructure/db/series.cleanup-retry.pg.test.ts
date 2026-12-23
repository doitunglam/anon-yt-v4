import type {
  AgentEvent,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { SeriesService } from '../../application/series.service.js';
import type { EventBus, SeriesJobQueue } from '../../domain/ports.js';
import { createTestDatabase, outcome, type TestDatabase } from '../../testing/pg-test-db.js';
import { seedState, seriesRow } from '../../testing/series-pg-fixtures.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleRunRepository } from './drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';

// ROOT-FIX round 5, D7 (specs/changes/series REQ-series-017 M7, M8, N6): every failed event
// committed on the failed-enqueue path — including by the cleanup retry in finally (guarded with
// firstErrorMessage !== null) — is published to eventBus so every live streamPlanEvents subscriber
// terminates with failed.

let t: TestDatabase;
let service: SeriesService;
let channelId: string;

const RECORD_ERROR = 'connection terminated unexpectedly';

const subscribers = new Map<string, Set<(event: AgentEvent) => void>>();
let publishedEvents: AgentEvent[] = [];

const bus: EventBus = {
  publishEvent: async (event: AgentEvent) => {
    publishedEvents.push(event);
    const handlers = subscribers.get(event.runId);
    if (handlers) {
      for (const handler of [...handlers]) {
        handler(event);
      }
    }
  },
  publishControl: async (_m: RunControlMessage) => {},
  subscribeRunEvents: async (runId, handler) => {
    let set = subscribers.get(runId);
    if (!set) {
      set = new Set();
      subscribers.set(runId, set);
    }
    set.add(handler);
    return async () => {
      subscribers.get(runId)?.delete(handler);
    };
  },
};

interface ActiveFailureHook {
  errorMessage: string;
  fired: Array<() => boolean>;
  streamDone: Promise<AgentEvent[]> | null;
  abortController: AbortController | null;
}

let activeHook: ActiveFailureHook | null = null;

async function openLiveStreamAndRefuse(seriesId: string): Promise<never> {
  const hook = activeHook;
  if (!hook) {
    throw new Error('unexpected enqueue call without active hook');
  }
  const ac = new AbortController();
  hook.abortController = ac;
  const gen = service.streamPlanEvents({ seriesId }, ac.signal);

  // Consume the replayed seq-1 `queued` event so subscribeRunEvents is registered and the
  // generator is about to park on its live wait.
  const first = await gen.next();
  expect(first.done).toBe(false);
  expect(first.value?.type).toBe('queued');

  const collected: AgentEvent[] = first.value ? [first.value] : [];
  hook.streamDone = (async () => {
    for await (const event of gen) {
      collected.push(event);
    }
    return collected;
  })();

  // Yield briefly so streamPlanEvents finishes its findById check and parks on notify.
  await new Promise((resolve) => setTimeout(resolve, 25));

  // Fail the first locking statement of failQueuedRun (in the catch block) once so cleanup falls
  // through to the finally retry.
  hook.fired.push(
    t.gate.failNext((sql) => /\bfor\s+(update|share)\b/i.test(sql), RECORD_ERROR).fired,
  );
  throw new Error(hook.errorMessage);
}

const queue: SeriesJobQueue = {
  enqueueSeriesPlanStart: async (p: Omit<SeriesPlanStartJobData, 'kind'>) =>
    openLiveStreamAndRefuse(p.seriesId),
  enqueueSeriesPlanResume: async (p: Omit<SeriesPlanResumeJobData, 'kind'>) =>
    openLiveStreamAndRefuse(p.seriesId),
  enqueueSeriesPlanRetry: async (p: Omit<SeriesPlanRetryJobData, 'kind'>) =>
    openLiveStreamAndRefuse(p.seriesId),
};

beforeAll(async () => {
  t = await createTestDatabase();
  service = new SeriesService({
    seriesRepository: new DrizzleSeriesRepository(t.gatedDb),
    channelRepository: new DrizzleChannelRepository(t.gatedDb),
    runRepository: new DrizzleRunRepository(t.gatedDb),
    seriesJobQueue: queue,
    eventBus: bus,
    entityIdGenerator: { nextId: () => randomUUID() },
    idGenerator: { nextRunId: () => `run_${randomUUID()}`, nextTraceId: () => randomUUID() },
    clock: { now: () => new Date() },
  });
  const channels = new ChannelsService({
    channelRepository: new DrizzleChannelRepository(t.db),
    idGenerator: { nextId: () => randomUUID() },
    clock: { now: () => new Date() },
  });
  channelId = (await channels.createChannel({ name: 'Anon Analyst', niche: 'finance' })).id;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'TIMEOUT'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<'TIMEOUT'>((resolve) => {
        timer = setTimeout(() => resolve('TIMEOUT'), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

describe('REQ-series-017 cleanup retry in finally publishes failed event (Postgres)', () => {
  it('[REQ-series-017.S16] cleanup retry in finally publishes its failed event so live streams terminate', async () => {
    const a = await service.createSeries({
      channelId,
      title: 'Hidden Balance Sheets',
      topic: 'Leases',
      episodeCount: 3,
    });
    const b = await service.createSeries({
      channelId,
      title: 'Empty Error Case',
      topic: 'Leases',
      episodeCount: 3,
    });
    const c = await service.createSeries({
      channelId,
      title: 'Off-Balance Leases',
      topic: 'Leases',
      episodeCount: 3,
    });
    await seedState(t.pool, c.id, 'failed-task');

    const cases: Array<{
      name: string;
      seriesId: string;
      errorMessage: string;
      expectedTask: string;
      action: () => Promise<unknown>;
    }> = [
      {
        name: 'ser_a start (redis down)',
        seriesId: a.id,
        errorMessage: 'redis down',
        expectedTask: 'series.plan.draft',
        action: () => service.startPlan({ seriesId: a.id }),
      },
      {
        name: 'ser_b start (empty message -> firstErrorMessage !== null)',
        seriesId: b.id,
        errorMessage: '',
        expectedTask: 'series.plan.draft',
        action: () => service.startPlan({ seriesId: b.id }),
      },
      {
        name: 'ser_c retry (redis down)',
        seriesId: c.id,
        errorMessage: 'redis down',
        expectedTask: 'series.plan.review',
        action: () => service.retryPlanTask({ seriesId: c.id }),
      },
    ];

    for (const tc of cases) {
      publishedEvents = [];
      const hook: ActiveFailureHook = {
        errorMessage: tc.errorMessage,
        fired: [],
        streamDone: null,
        abortController: null,
      };
      activeHook = hook;

      try {
        const result = await outcome(tc.action());
        t.gate.disarm();

        expect(
          hook.fired.length > 0 && hook.fired.every((f) => f()),
          `${tc.name}: catch-block failQueuedRun failed once so finally retry ran`,
        ).toBe(true);
        expect(result.ok, `${tc.name}: action answers an error`).toBe(false);

        const row = await seriesRow(t.pool, tc.seriesId);
        const runId = String(row?.active_run_id);
        const expectedError = `Could not queue the job: ${tc.errorMessage}`;

        expect(row, `${tc.name}: series committed failed`).toMatchObject({
          plan_status: 'failed',
          failed_task: tc.expectedTask,
          failed_error: expectedError,
        });

        // M8: eventBus.publishEvent must have received the failed event committed in finally.
        const publishedFailed = publishedEvents.find(
          (e) => e.runId === runId && e.type === 'failed',
        );
        expect(
          publishedFailed,
          `${tc.name}: eventBus.publishEvent received the failed event`,
        ).toBeDefined();
        expect(publishedFailed).toMatchObject({
          runId,
          type: 'failed',
          failedTask: tc.expectedTask,
          error: expectedError,
        });

        // M8 / N6: live streamPlanEvents subscriber must receive failed and terminate without hanging.
        expect(hook.streamDone).not.toBeNull();
        const streamed = await raceWithTimeout(hook.streamDone!, 1500);
        expect(streamed, `${tc.name}: live stream terminated instead of hanging`).not.toBe(
          'TIMEOUT',
        );
        const eventsReceived = streamed as AgentEvent[];
        expect(eventsReceived.at(-1)).toMatchObject({
          runId,
          type: 'failed',
          failedTask: tc.expectedTask,
          error: expectedError,
        });
      } finally {
        hook.abortController?.abort();
        activeHook = null;
        t.gate.disarm();
      }
    }
  }, 30_000);
});
