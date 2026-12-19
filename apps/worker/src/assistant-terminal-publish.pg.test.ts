import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';
import { loadWorkerAssistantModules, seedAssistantBaseInPg } from './testing/ai-support-harness.js';

/**
 * REQ-ai-support-013 M1: `markTurnCompleted`, `markTurnFailed` and `failAbandonedTurn` commit the
 * turn, the run and the terminal `run_events` row in ONE transaction **and publish the terminal
 * event**. The publish is what `assistant.stream` relays to the owner's panel
 * (REQ-ai-support-002 M2): an event that is only stored in Postgres is never delivered to an open
 * stream, so the panel would keep the turn `running` and never render its card.
 */
let t: WorkerTestDatabase;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('assistant terminal events are published (REQ-ai-support-013 M1)', () => {
  it('[REQ-ai-support-013.S1] markTurnCompleted publishes the committed completed event', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_pub_s1_c',
      turnId: 'turn_pub_s1_c',
      runId: 'run_pub_s1_c',
      proposalId: 'prop_pub_s1_c',
      turnStatus: 'running',
    });
    const published: Array<{ type?: string; runId?: string; seq?: number }> = [];
    const store = new mods.AssistantTurnStore(t.pool, async (event: { type?: string }) => {
      published.push(event);
    });

    await store.markTurnCompleted({
      turnId,
      runId,
      replyText: 'Done',
      understoodRequest: { summary: 'Done', intent: 'reply', mode: 'propose' },
    });

    expect(published.map((event) => [event.runId, event.type])).toEqual([[runId, 'completed']]);
  });

  it('[REQ-ai-support-013.S1] markTurnFailed publishes the committed failed event', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_pub_s1_f',
      turnId: 'turn_pub_s1_f',
      runId: 'run_pub_s1_f',
      proposalId: 'prop_pub_s1_f',
      turnStatus: 'running',
      runStatus: 'running',
    });
    const published: Array<{ type?: string; runId?: string }> = [];
    const store = new mods.AssistantTurnStore(t.pool, async (event: { type?: string }) => {
      published.push(event);
    });

    await store.markTurnFailed({ turnId, runId, error: 'Boom' });

    expect(published.map((event) => [event.runId, event.type])).toEqual([[runId, 'failed']]);
  });

  it('[REQ-ai-support-013.S1] markTurnRunning publishes the committed running event so the stream opens live', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_pub_s1_r',
      turnId: 'turn_pub_s1_r',
      runId: 'run_pub_s1_r',
      proposalId: 'prop_pub_s1_r',
      turnStatus: 'queued',
      runStatus: 'queued',
    });
    const published: Array<{ type?: string; runId?: string }> = [];
    const store = new mods.AssistantTurnStore(t.pool, async (event: { type?: string }) => {
      published.push(event);
    });

    await store.markTurnRunning({ turnId, runId });

    expect(published.map((event) => [event.runId, event.type])).toEqual([[runId, 'running']]);
  });

  it('[REQ-ai-support-013.S1] a superseded write publishes nothing', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_pub_s1_n',
      turnId: 'turn_pub_s1_n',
      runId: 'run_pub_s1_n',
      proposalId: 'prop_pub_s1_n',
      turnStatus: 'cancelled',
      runStatus: 'cancelled',
    });
    const published: Array<{ type?: string }> = [];
    const store = new mods.AssistantTurnStore(t.pool, async (event: { type?: string }) => {
      published.push(event);
    });

    await expect(
      store.markTurnCompleted({
        turnId,
        runId,
        replyText: 'Late',
        understoodRequest: { summary: 'Late', intent: 'reply', mode: 'propose' },
      }),
    ).rejects.toThrow(/superseded/i);

    // Nothing is published for a superseded write. This is only meaningful because the same
    // publisher *does* receive the events of a write that lands, so the assertion below proves the
    // publisher is wired rather than that it is inert.
    expect(published).toEqual([]);
  });

  it('[REQ-ai-support-013.S1] the same recording publisher receives an event when a write does land', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_pub_s1_land',
      turnId: 'turn_pub_s1_land',
      runId: 'run_pub_s1_land',
      proposalId: 'prop_pub_s1_land',
      turnStatus: 'running',
      runStatus: 'running',
    });
    const published: Array<{ type?: string }> = [];
    const store = new mods.AssistantTurnStore(t.pool, async (event: { type?: string }) => {
      published.push(event);
    });

    await store.markTurnFailed({ turnId, runId, error: 'Boom' });

    expect(published.map((event) => event.type)).toEqual(['failed']);
  });

  it('[REQ-ai-support-013.S1] a store constructed without a publisher throws instead of dropping events', async () => {
    const mods = await loadWorkerAssistantModules();
    // A JavaScript caller can pass nothing even where the types say otherwise; the store must
    // refuse rather than silently commit writes and drop every stream event.
    expect(
      () => new (mods.AssistantTurnStore as unknown as new (pool: unknown) => unknown)(t.pool),
    ).toThrow(/requires a publish\(event\) function/i);
  });
});
