import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import type { EventBus } from '../../domain/ports.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { loadApiAssistantModules } from '../../testing/in-memory-assistant.js';
import { createTestDatabase, interleave, type TestDatabase } from '../../testing/pg-test-db.js';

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

  const channelsService = new ChannelsService({
    channelRepository: new DrizzleChannelRepository(db),
    idGenerator: { nextId: () => `ch_${randomUUID()}` },
    clock: { now: () => new Date() },
  });

  const repo = new mods.DrizzleAssistantRepository(db);
  const catalogue = new mods.ActionCatalogueService({
    channelsService,
    assistantRepository: repo,
  });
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

  return { mods, repo, service, channelsService, enqueuedTurns, publishedEvents, controlMessages };
}

async function seedOpenProposalInPg(
  pool: pg.Pool,
  opts: {
    channelId: string;
    threadId: string;
    turnId: string;
    runId: string;
    proposalId: string;
    actionId: string;
    initialDescription?: string;
    proposedDescription?: string;
  },
): Promise<{ baseUpdatedAt: string }> {
  const initialDesc = opts.initialDescription ?? 'Old desc';
  const proposedDesc = opts.proposedDescription ?? 'Proposed desc';

  const chRes = await pool.query<{ updated_at: Date }>(
    `INSERT INTO channels (id, name, niche, description)
     VALUES ($1, 'Macro Watch', 'custom', $2)
     ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, updated_at = now()
     RETURNING updated_at`,
    [opts.channelId, initialDesc],
  );
  const baseUpdatedAt = chRes.rows[0]!.updated_at.toISOString();

  await pool.query(
    `INSERT INTO runs (id, status, prompt) VALUES ($1, 'completed', 'assistant turn') ON CONFLICT (id) DO NOTHING`,
    [opts.runId],
  );
  await pool.query(
    `INSERT INTO assistant_threads (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
    [opts.threadId],
  );
  await pool.query(
    `INSERT INTO assistant_turns (id, thread_id, run_id, mode, status, user_message, proposal_id)
     VALUES ($1, $2, $3, 'propose', 'completed', 'Update channel', $4)
     ON CONFLICT (id) DO NOTHING`,
    [opts.turnId, opts.threadId, opts.runId, opts.proposalId],
  );
  await pool.query(
    `INSERT INTO assistant_proposals (id, thread_id, turn_id, mode, status, understood_request)
     VALUES ($1, $2, $3, 'propose', 'open', $4::jsonb)
     ON CONFLICT (id) DO UPDATE SET status = 'open'`,
    [
      opts.proposalId,
      opts.threadId,
      opts.turnId,
      JSON.stringify({ summary: 'Update channel', intent: 'channel.update', mode: 'propose' }),
    ],
  );
  await pool.query(
    `INSERT INTO assistant_proposal_actions
       (id, proposal_id, "order", action_id, label, kind, item_kind, item_id, item_title, input, base_snapshot, diff, status)
     VALUES ($1, $2, 1, 'channel.update', 'Update channel', 'quick-write', 'channel', $3, 'Macro Watch', $4::jsonb, $5::jsonb, $6::jsonb, 'held')
     ON CONFLICT (id) DO UPDATE SET status = 'held', base_snapshot = EXCLUDED.base_snapshot`,
    [
      opts.actionId,
      opts.proposalId,
      opts.channelId,
      JSON.stringify({ channelId: opts.channelId, description: proposedDesc }),
      JSON.stringify({ description: initialDesc, updatedAt: baseUpdatedAt }),
      JSON.stringify([{ field: 'description', before: initialDesc, after: proposedDesc }]),
    ],
  );
  return { baseUpdatedAt };
}

async function seedAppliedActionInPg(
  pool: pg.Pool,
  opts: {
    channelId: string;
    threadId: string;
    turnId: string;
    runId: string;
    proposalId: string;
    actionId: string;
  },
): Promise<void> {
  const chRes = await pool.query<{ updated_at: Date }>(
    `INSERT INTO channels (id, name, niche, description)
     VALUES ($1, 'Macro Watch', 'custom', 'After assistant')
     ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, updated_at = now()
     RETURNING updated_at`,
    [opts.channelId],
  );
  const afterUpdatedAt = chRes.rows[0]!.updated_at.toISOString();

  await pool.query(
    `INSERT INTO runs (id, status, prompt) VALUES ($1, 'completed', 'assistant turn') ON CONFLICT (id) DO NOTHING`,
    [opts.runId],
  );
  await pool.query(
    `INSERT INTO assistant_threads (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
    [opts.threadId],
  );
  await pool.query(
    `INSERT INTO assistant_turns (id, thread_id, run_id, mode, status, user_message, proposal_id)
     VALUES ($1, $2, $3, 'yolo', 'completed', 'Update channel', $4)
     ON CONFLICT (id) DO NOTHING`,
    [opts.turnId, opts.threadId, opts.runId, opts.proposalId],
  );
  await pool.query(
    `INSERT INTO assistant_proposals (id, thread_id, turn_id, mode, status, understood_request)
     VALUES ($1, $2, $3, 'yolo', 'applied', $4::jsonb)
     ON CONFLICT (id) DO UPDATE SET status = 'applied'`,
    [
      opts.proposalId,
      opts.threadId,
      opts.turnId,
      JSON.stringify({ summary: 'Update channel', intent: 'channel.update', mode: 'yolo' }),
    ],
  );
  await pool.query(
    `INSERT INTO assistant_proposal_actions
       (id, proposal_id, "order", action_id, label, kind, item_kind, item_id, item_title, input, before_snapshot, after_snapshot, diff, status)
     VALUES ($1, $2, 1, 'channel.update', 'Update channel', 'quick-write', 'channel', $3, 'Macro Watch', $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, 'applied')
     ON CONFLICT (id) DO UPDATE SET status = 'applied', after_snapshot = EXCLUDED.after_snapshot`,
    [
      opts.actionId,
      opts.proposalId,
      opts.channelId,
      JSON.stringify({ channelId: opts.channelId, description: 'After assistant' }),
      JSON.stringify({ description: 'Before assistant' }),
      JSON.stringify({ description: 'After assistant', updatedAt: afterUpdatedAt }),
      JSON.stringify([{ field: 'description', before: 'Before assistant', after: 'After assistant' }]),
    ],
  );
}

describe('AI Support Postgres concurrency & invariants (REQ-ai-support-011.S4, REQ-ai-support-012)', () => {
  it('[REQ-ai-support-011.S4] owner UI edit commits while Propose Apply or YOLO tool is held (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);
    expect(a.service).toBeDefined();
    expect(b.service).toBeDefined();

    await seedOpenProposalInPg(t.pool, {
      channelId: 'ch_race_11s4',
      threadId: 'thr_race_11s4',
      turnId: 'turn_race_11s4',
      runId: 'run_race_11s4',
      proposalId: 'prop_race_11s4',
      actionId: 'act_race_11s4',
    });

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.applyProposal({ proposalId: 'prop_race_11s4' }),
      () =>
        b.channelsService.updateChannel({
          channelId: 'ch_race_11s4',
          description: 'Owner UI wins',
        }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(true);
    if (resA.ok) {
      expect(resA.value.proposal.status).toBe('stale');
      expect(resA.value.proposal.actions[0]?.status).toBe('refused');
      expect(resA.value.proposal.actions[0]?.reason).toMatch(/Changed since proposed/i);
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
    const active = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM assistant_turns WHERE thread_id = 'thr_c12_s1' AND status IN ('queued', 'running')`,
    );
    expect(Number(active.rows[0]?.count)).toBe(1);
  });

  it('[REQ-ai-support-012.S2] concurrent applyProposal on the same open proposal returns CONFLICT to the loser (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    await seedOpenProposalInPg(t.pool, {
      channelId: 'ch_c12_s2',
      threadId: 'thr_c12_s2',
      turnId: 'turn_c12_s2',
      runId: 'run_c12_s2',
      proposalId: 'prop_c12_s2',
      actionId: 'act_c12_s2',
      proposedDescription: 'Applied once',
    });

    const { a: resA, b: resB } = await interleave(
      t,
      () => a.service.applyProposal({ proposalId: 'prop_c12_s2' }),
      () => b.service.applyProposal({ proposalId: 'prop_c12_s2' }),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.error).toBeInstanceOf(a.mods.AssistantConflictError);
    const ch = await t.pool.query<{ description: string }>(
      `SELECT description FROM channels WHERE id = 'ch_c12_s2'`,
    );
    expect(ch.rows[0]?.description).toBe('Applied once');
  });

  it('[REQ-ai-support-012.S3] applyProposal racing with discardProposal settles cleanly in both orders (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    await seedOpenProposalInPg(t.pool, {
      channelId: 'ch_c12_s3_a',
      threadId: 'thr_c12_s3_a',
      turnId: 'turn_c12_s3_a',
      runId: 'run_c12_s3_a',
      proposalId: 'prop_c12_s3_a',
      actionId: 'act_c12_s3_a',
    });
    const r1 = await interleave(
      t,
      () => a.service.applyProposal({ proposalId: 'prop_c12_s3_a' }),
      () => b.service.discardProposal({ proposalId: 'prop_c12_s3_a' }),
    );
    expect(r1.b.ok).toBe(true);
    expect(r1.a.ok).toBe(false);
    if (!r1.a.ok) expect(r1.a.error).toBeInstanceOf(a.mods.AssistantConflictError);

    await seedOpenProposalInPg(t.pool, {
      channelId: 'ch_c12_s3_b',
      threadId: 'thr_c12_s3_b',
      turnId: 'turn_c12_s3_b',
      runId: 'run_c12_s3_b',
      proposalId: 'prop_c12_s3_b',
      actionId: 'act_c12_s3_b',
    });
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

    await seedAppliedActionInPg(t.pool, {
      channelId: 'ch_c12_s4',
      threadId: 'thr_c12_s4',
      turnId: 'turn_c12_s4',
      runId: 'run_c12_s4',
      proposalId: 'prop_c12_s4',
      actionId: 'act_c12_s4',
    });

    const undoRace = await interleave(
      t,
      () => a.service.undoAction({ actionId: 'act_c12_s4' }),
      () => b.service.undoAction({ actionId: 'act_c12_s4' }),
    );
    expect(undoRace.b.ok).toBe(true);
    expect(undoRace.a.ok).toBe(false);
    if (!undoRace.a.ok) expect(undoRace.a.error).toBeInstanceOf(a.mods.AssistantConflictError);
    const ch = await t.pool.query<{ description: string }>(
      `SELECT description FROM channels WHERE id = 'ch_c12_s4'`,
    );
    expect(ch.rows[0]?.description).toBe('Before assistant');

    await t.pool.query(
      `INSERT INTO assistant_threads (id) VALUES ('thr_c12_s4_q') ON CONFLICT (id) DO NOTHING`,
    );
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

  it('[REQ-ai-support-012.S5] failed enqueue followed by transient failQueuedTurn error preserves reason and publishes failed event (Postgres)', async () => {
    const failing = await makePgAssistant(t.gatedDb, { queueError: 'Redis down' });
    const b = await makePgAssistant(t.db);

    await t.pool.query(
      `INSERT INTO assistant_threads (id) VALUES ('thr_c12_s5_dbl') ON CONFLICT (id) DO NOTHING`,
    );

    const injected = t.gate.failNext(
      (sql) => /update\s+assistant_turns\b/i.test(sql) || /select\b[\s\S]*assistant_turns[\s\S]*for\s+update/i.test(sql),
      'Transient DB blip during failQueuedTurn',
    );

    await expect(
      failing.service.sendMessage({
        threadId: 'thr_c12_s5_dbl',
        message: 'Double failure test',
        mode: 'propose',
      }),
    ).rejects.toThrow(/Redis down/);

    expect(injected.fired()).toBe(true);
    const turnRow = await t.pool.query<{ status: string; failed_error: string }>(
      `SELECT status, failed_error FROM assistant_turns WHERE thread_id = 'thr_c12_s5_dbl' ORDER BY created_at DESC LIMIT 1`,
    );
    expect(turnRow.rows[0]?.status).toBe('failed');
    expect(turnRow.rows[0]?.failed_error).toContain('Could not queue the turn: Redis down');
    expect(turnRow.rows[0]?.failed_error).not.toMatch(/unknown error/i);
    expect(failing.publishedEvents.some((e) => e.type === 'failed')).toBe(true);

    const okAfter = await b.service.sendMessage({
      threadId: 'thr_c12_s5_dbl',
      message: 'Thread unblocked after double failure',
      mode: 'propose',
    });
    expect(okAfter.turn.status).toBe('queued');
  });

  it('[REQ-ai-support-012.S6] undoAction racing owner UI edit refuses Changed since, and concurrent cancelTurn / steerTurn returns CONFLICT (Postgres)', async () => {
    const a = await makePgAssistant(t.gatedDb);
    const b = await makePgAssistant(t.db);

    await seedAppliedActionInPg(t.pool, {
      channelId: 'ch_c12_s6',
      threadId: 'thr_c12_s6_undo',
      turnId: 'turn_c12_s6_undo',
      runId: 'run_c12_s6_undo',
      proposalId: 'prop_c12_s6_undo',
      actionId: 'act_c12_s6_undo',
    });

    const undoVsEdit = await interleave(
      t,
      () => a.service.undoAction({ actionId: 'act_c12_s6_undo' }),
      () =>
        b.channelsService.updateChannel({
          channelId: 'ch_c12_s6',
          description: 'Owner edited after apply',
        }),
    );
    expect(undoVsEdit.b.ok).toBe(true);
    expect(undoVsEdit.a.ok).toBe(false);
    if (!undoVsEdit.a.ok) {
      expect(undoVsEdit.a.error).toBeInstanceOf(a.mods.AssistantConflictError);
      expect((undoVsEdit.a.error as Error).message).toMatch(/Changed since/i);
    }
    const ch = await t.pool.query<{ description: string }>(
      `SELECT description FROM channels WHERE id = 'ch_c12_s6'`,
    );
    expect(ch.rows[0]?.description).toBe('Owner edited after apply');

    await t.pool.query(
      `INSERT INTO assistant_threads (id) VALUES ('thr_c12_s6_cancel') ON CONFLICT (id) DO NOTHING`,
    );
    const sent = await b.service.sendMessage({
      threadId: 'thr_c12_s6_cancel',
      message: 'Cancel race',
      mode: 'propose',
    });

    const cancelRace = await interleave(
      t,
      () => a.service.cancelTurn({ turnId: sent.turnId }),
      () => b.service.cancelTurn({ turnId: sent.turnId }),
    );
    expect(cancelRace.b.ok).toBe(true);
    expect(cancelRace.a.ok).toBe(false);
    if (!cancelRace.a.ok) expect(cancelRace.a.error).toBeInstanceOf(a.mods.AssistantConflictError);

    await expect(
      b.service.steerTurn({ turnId: sent.turnId, message: 'Too late after cancel' }),
    ).rejects.toBeInstanceOf(a.mods.AssistantConflictError);
  });
});
