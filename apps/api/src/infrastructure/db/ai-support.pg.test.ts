import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EventBus } from '../../domain/ports.js';
import { loadApiAssistantModules } from '../../test/in-memory-assistant.js';
import { createTestDatabase, interleave, type TestDatabase } from '../../test/pg-test-db.js';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function makePgAssistant(db: TestDatabase['db'], options: { queueError?: string } = {}) {
  const mods = await loadApiAssistantModules();
  const enqueuedTurns: unknown[] = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];

  const assistantJobQueue = {
    enqueueAssistantTurn: vi.fn(async (payload?: unknown) => {
      if (options.queueError) throw new Error(options.queueError);
      enqueuedTurns.push(payload ?? {});
    }),
    pushSteeringMessage: vi.fn(async () => {}),
  };

  const eventBus: EventBus = {
    async publishEvent(event) {
      publishedEvents.push(event);
    },
    async publishControl(msg) {
      controlMessages.push(msg);
    },
    async subscribeRunEvents() {
      return async () => {};
    },
  };

  const repo = new mods.DrizzleAssistantRepository(db);
  const catalogue = new mods.ActionCatalogueService({ assistantRepository: repo });
  const service = new mods.AssistantService({
    assistantRepository: repo,
    actionCatalogue: catalogue,
    assistantJobQueue,
    eventBus,
    idGenerator: {
      nextTurnId: () => `turn_${randomUUID()}`,
      nextRunId: () => `run_${randomUUID()}`,
      nextTraceId: () => `trace_${randomUUID()}`,
      nextProposalId: () => `prop_${randomUUID()}`,
    },
    clock: { now: () => new Date() },
  });

  return { mods, repo, service, enqueuedTurns, publishedEvents, controlMessages };
}

describe('AI Support Postgres concurrency & invariants (REQ-ai-support-011.S4, REQ-ai-support-012)', () => {
  it('[REQ-ai-support-011.S4] owner UI edit commits while Propose Apply or YOLO tool is held (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);
    expect(a.service).toBeDefined();
    expect(b.service).toBeDefined();

    await t.pool.query(
      `INSERT INTO channels (id, name, niche, description)
       VALUES ('ch_race_11s4', 'Macro Watch', 'finance', 'Old desc')
       ON CONFLICT (id) DO NOTHING`,
    );

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.applyProposal({ proposalId: 'prop_race_11s4' }),
      () =>
        t.pool.query(
          `UPDATE channels SET description = 'Owner UI wins', updated_at = now() WHERE id = 'ch_race_11s4'`,
        ),
    );

    expect(resB.ok).toBe(true);
    if (resA.ok) {
      expect(resA.value.proposal.status).toBe('stale');
    }
    const row = await t.pool.query<{ description: string }>(
      `SELECT description FROM channels WHERE id = 'ch_race_11s4'`,
    );
    expect(row.rows[0]?.description).toBe('Owner UI wins');
  });

  it('[REQ-ai-support-012.S1] concurrent sendMessage on the same thread returns CONFLICT to the loser (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    await t.pool.query(
      `INSERT INTO assistant_threads (id) VALUES ('thr_c12_s1') ON CONFLICT (id) DO NOTHING`,
    );

    const { a: resA, b: resB } = await interleave(
      t,
      () =>
        a.service.sendMessage({
          threadId: 'thr_c12_s1',
          message: 'Message A',
          mode: 'propose',
        }),
      () =>
        b.service.sendMessage({
          threadId: 'thr_c12_s1',
          message: 'Message B',
          mode: 'propose',
        }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.AssistantConflictError);
    expect(a.enqueuedTurns.length + b.enqueuedTurns.length).toBe(1);
  });

  it('[REQ-ai-support-012.S2] concurrent applyProposal on the same open proposal returns CONFLICT to the loser (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.applyProposal({ proposalId: 'prop_c12_s2' }),
      () => b.service.applyProposal({ proposalId: 'prop_c12_s2' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.AssistantConflictError);
  });

  it('[REQ-ai-support-012.S3] applyProposal racing with discardProposal settles cleanly in both orders (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    const r1 = await interleave(
      t,
      () => a.service.applyProposal({ proposalId: 'prop_c12_s3_a' }),
      () => b.service.discardProposal({ proposalId: 'prop_c12_s3_a' }),
    );
    expect(r1.b.ok).toBe(true);
    expect(r1.a.ok).toBe(false);
    if (!r1.a.ok) expect(r1.a.error).toBeInstanceOf(a.mods.AssistantConflictError);

    const r2 = await interleave(
      t,
      () => a.service.discardProposal({ proposalId: 'prop_c12_s3_b' }),
      () => b.service.applyProposal({ proposalId: 'prop_c12_s3_b' }),
    );
    expect(r2.b.ok).toBe(true);
    expect(r2.a.ok).toBe(false);
    if (!r2.a.ok) expect(r2.a.error).toBeInstanceOf(a.mods.AssistantConflictError);
  });

  it('[REQ-ai-support-012.S4] concurrent undoAction returns CONFLICT to loser and failed sendMessage enqueue closes turn (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    const undoRace = await interleave(
      t,
      () => a.service.undoAction({ actionId: 'act_c12_s4' }),
      () => b.service.undoAction({ actionId: 'act_c12_s4' }),
    );
    expect(undoRace.b.ok).toBe(true);
    expect(undoRace.a.ok).toBe(false);
    if (!undoRace.a.ok) expect(undoRace.a.error).toBeInstanceOf(a.mods.AssistantConflictError);

    const failing = await makePgAssistant(t.db, { queueError: 'Redis down' });
    await expect(
      failing.service.sendMessage({
        threadId: 'thr_c12_s4_q',
        message: 'Queue failure test',
        mode: 'propose',
      }),
    ).rejects.toThrow(/Redis down/);
    expect(failing.publishedEvents.some((e) => e.type === 'failed')).toBe(true);

    const okAfter = await b.service.sendMessage({
      threadId: 'thr_c12_s4_q',
      message: 'Retry after enqueue failure',
      mode: 'propose',
    });
    expect(okAfter.turn.status).toBe('queued');
  });
});
