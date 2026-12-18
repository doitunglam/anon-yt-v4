import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createWorkerTestDatabase,
  interleave,
  type WorkerTestDatabase,
} from './testing/pg-test-db.js';
import { loadWorkerAssistantModules, seedAssistantBaseInPg } from './testing/ai-support-harness.js';

let t: WorkerTestDatabase;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function cancelTurnInPg(turnId: string, runId: string): Promise<void> {
  await t.pool.query(`UPDATE assistant_turns SET status = 'cancelled' WHERE id = $1`, [turnId]);
  await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
  const seqRes = await t.pool.query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(seq), 0)::int + 1 AS next_seq FROM run_events WHERE run_id = $1`,
    [runId],
  );
  const seq = seqRes.rows[0]!.next_seq;
  await t.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, $2, 'cancelled', $3::jsonb, $4)`,
    [runId, seq, JSON.stringify({ type: 'cancelled', runId, seq }), `trace_${runId}`],
  );
}

async function runEventTypes(runId: string): Promise<string[]> {
  const res = await t.pool.query<{ type: string }>(
    `SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq ASC`,
    [runId],
  );
  return res.rows.map((r) => r.type);
}

/**
 * The publisher these tests pass explicitly: they assert the *writes* the store commits (statuses,
 * rows, CAS outcomes), and delivery of the committed events is proved separately by
 * `assistant-terminal-publish.pg.test.ts` against a recording publisher. The store requires a
 * publisher, so the no-op is stated at the call site rather than defaulted inside it.
 */
const noPublish = async (): Promise<void> => {};

describe('AI Support worker Postgres CAS races & reliability (REQ-ai-support-011.S1..S3, S5, REQ-ai-support-013)', () => {
  it('[REQ-ai-support-011.S1] owner cancelTurn commits while worker markTurnCompleted is held (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s1',
      turnId: 'turn_w11_s1',
      runId: 'run_w11_s1',
      proposalId: 'prop_w11_s1',
    });
    const store = new mods.AssistantTurnStore(t.gatedPool, noPublish);

    const { a: resA, b: resB } = await interleave(
      t,
      () =>
        store.markTurnCompleted({
          turnId,
          runId,
          replyText: 'Done',
          understoodRequest: { summary: 'Update channel', intent: 'channel.update', mode: 'propose' },
        }),
      () => cancelTurnInPg(turnId, runId),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(String((resA.error as Error)?.message ?? resA.error)).toMatch(/superseded/i);

    const row = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [turnId],
    );
    expect(row.rows[0]?.status).toBe('cancelled');
    const types = await runEventTypes(runId);
    expect(types[types.length - 1]).toBe('cancelled');
    expect(types).not.toContain('completed');
    expect(types).not.toContain('failed');
  });

  it('[REQ-ai-support-011.S2] owner cancelTurn during in-flight model call aborts cleanly (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { threadId, turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s2',
      turnId: 'turn_w11_s2',
      runId: 'run_w11_s2',
      proposalId: 'prop_w11_s2',
      turnStatus: 'queued',
      runStatus: 'queued',
    });
    const store = new mods.AssistantTurnStore(t.pool, noPublish);
    const abortController = new AbortController();
    const model = {
      generate: vi.fn(async (_input: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
        await cancelTurnInPg(turnId, runId);
        abortController.abort();
        if (opts?.signal?.aborted) {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          throw err;
        }
        return {};
      }),
    };

    await expect(
      mods.handleAssistantTurnJob(
        { store, model, abortSignal: abortController.signal },
        { data: { threadId, turnId, runId, mode: 'propose', message: 'Cancel me' } },
      ),
    ).resolves.toBeUndefined();

    const row = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [turnId],
    );
    expect(row.rows[0]?.status).toBe('cancelled');
    const types = await runEventTypes(runId);
    expect(types[types.length - 1]).toBe('cancelled');
    expect(types.filter((x) => x === 'cancelled')).toHaveLength(1);
    expect(types).not.toContain('failed');
  });

  it('[REQ-ai-support-011.S3] owner discardProposal commits while worker recordProposalAction is held (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { runId, proposalId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s3',
      turnId: 'turn_w11_s3',
      runId: 'run_w11_s3',
      proposalId: 'prop_w11_s3',
    });
    const store = new mods.AssistantTurnStore(t.gatedPool, noPublish);

    const { a: resA, b: resB } = await interleave(
      t,
      () =>
        store.recordProposalAction({
          runId,
          proposalId,
          actionId: 'channel.update',
          label: 'Update channel',
          kind: 'quick-write',
        }),
      () =>
        t.pool.query(`UPDATE assistant_proposals SET status = 'discarded' WHERE id = $1`, [
          proposalId,
        ]),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(String((resA.error as Error)?.message ?? resA.error)).toMatch(/superseded/i);

    const row = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_proposals WHERE id = $1`,
      [proposalId],
    );
    expect(row.rows[0]?.status).toBe('discarded');
    const actions = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM assistant_proposal_actions WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(Number(actions.rows[0]?.count)).toBe(0);
  });

  it('[REQ-ai-support-011.S5] owner cancelTurn commits while worker markTurnFailed or failAbandonedTurn is held (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { threadId, turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s5',
      turnId: 'turn_w11_s5',
      runId: 'run_w11_s5',
      proposalId: 'prop_w11_s5',
      turnStatus: 'queued',
      runStatus: 'queued',
    });
    const store = new mods.AssistantTurnStore(t.gatedPool, noPublish);
    const model = {
      generate: vi.fn(async () => {
        throw new Error('Model boom');
      }),
    };

    const { a: resA, b: resB } = await interleave(
      t,
      () =>
        mods.handleAssistantTurnJob(
          { store, model },
          { data: { threadId, turnId, runId, mode: 'propose', message: 'Fail while cancelled' } },
        ),
      () => cancelTurnInPg(turnId, runId),
      (sql) => /update\s+assistant_turns\b/i.test(sql) && /failed/i.test(sql),
    );

    expect(resB.ok).toBe(true);
    expect(resA.ok).toBe(true);
    const row = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [turnId],
    );
    expect(row.rows[0]?.status).toBe('cancelled');
    const types = await runEventTypes(runId);
    expect(types[types.length - 1]).toBe('cancelled');
    expect(types).not.toContain('failed');
  });

  it('[REQ-ai-support-013.S1] turn completion and failure commit turn+run atomically in one transaction (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId: t1, runId: r1 } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w13_s1_a',
      turnId: 'turn_w13_s1_a',
      runId: 'run_w13_s1_a',
      proposalId: 'prop_w13_s1_a',
    });
    const { turnId: t2, runId: r2 } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w13_s1_b',
      turnId: 'turn_w13_s1_b',
      runId: 'run_w13_s1_b',
      proposalId: 'prop_w13_s1_b',
    });

    const store = new mods.AssistantTurnStore(t.pool, noPublish);
    await store.markTurnCompleted({
      turnId: t1,
      runId: r1,
      replyText: 'Completed atomically',
      understoodRequest: { summary: 'Done', intent: 'reply', mode: 'propose' },
    });
    const turnRow1 = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [t1],
    );
    const runRow1 = await t.pool.query<{ status: string }>(
      `SELECT status FROM runs WHERE id = $1`,
      [r1],
    );
    expect(turnRow1.rows[0]?.status).toBe('completed');
    expect(runRow1.rows[0]?.status).toBe('completed');
    expect((await runEventTypes(r1)).at(-1)).toBe('completed');

    const gatedStore = new mods.AssistantTurnStore(t.gatedPool, noPublish);
    t.gate.failNext((sql) => /update\s+runs\b/i.test(sql), 'Injected tx failure');
    await expect(
      gatedStore.markTurnFailed({ turnId: t2, runId: r2, error: 'Boom' }),
    ).rejects.toThrow(/Injected tx failure/);

    const turnRow2 = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [t2],
    );
    const runRow2 = await t.pool.query<{ status: string }>(
      `SELECT status FROM runs WHERE id = $1`,
      [r2],
    );
    expect(turnRow2.rows[0]?.status).toBe('running');
    expect(runRow2.rows[0]?.status).toBe('running');
    expect(await runEventTypes(r2)).not.toContain('failed');
  });

  it('[REQ-ai-support-013.S2] redelivered assistant:turn job on terminal or already-running turn is a no-op (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const store = new mods.AssistantTurnStore(t.pool, noPublish);

    for (const status of ['completed', 'cancelled', 'running'] as const) {
      const { threadId, turnId, runId } = await seedAssistantBaseInPg(t.pool, {
        threadId: `thr_w13_s2_${status}`,
        turnId: `turn_w13_s2_${status}`,
        runId: `run_w13_s2_${status}`,
        proposalId: `prop_w13_s2_${status}`,
        turnStatus: status,
        runStatus: status,
      });
      const eventsBefore = await runEventTypes(runId);
      const model = { generate: vi.fn(async () => ({})) };

      await mods.handleAssistantTurnJob(
        { store, model },
        { data: { threadId, turnId, runId, mode: 'propose', message: 'Redelivered' } },
      );

      expect(model.generate).not.toHaveBeenCalled();
      expect(await runEventTypes(runId)).toEqual(eventsBefore);
      const msgs = await t.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM assistant_messages WHERE turn_id = $1`,
        [turnId],
      );
      expect(Number(msgs.rows[0]?.count)).toBe(0);
    }
  });

  it('[REQ-ai-support-013.S3] stalled assistant:turn job invokes failAbandonedTurn and unblocks thread (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { threadId, turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w13_s3',
      turnId: 'turn_w13_s3',
      runId: 'run_w13_s3',
      proposalId: 'prop_w13_s3',
      turnStatus: 'running',
      runStatus: 'running',
    });
    const store = new mods.AssistantTurnStore(t.pool, noPublish);
    const published: Array<{ type?: string; runId?: string }> = [];

    await mods.failAbandonedTurn(
      {
        store,
        publishEvent: async (e: { type?: string; runId?: string }) => {
          published.push(e);
        },
      },
      { threadId, turnId, runId },
      'Worker stalled',
    );

    const turnRow = await t.pool.query<{ status: string; failed_error: string }>(
      `SELECT status, failed_error FROM assistant_turns WHERE id = $1`,
      [turnId],
    );
    const runRow = await t.pool.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [
      runId,
    ]);
    expect(turnRow.rows[0]?.status).toBe('failed');
    expect(turnRow.rows[0]?.failed_error).toMatch(/Worker stalled/i);
    expect(runRow.rows[0]?.status).toBe('failed');
    expect((await runEventTypes(runId)).at(-1)).toBe('failed');
    expect(published.some((e) => e.type === 'failed' && e.runId === runId)).toBe(true);

    await t.pool.query(
      `INSERT INTO runs (id, status, prompt) VALUES ('run_w13_s3_next', 'queued', 'next')`,
    );
    await expect(
      t.pool.query(
        `INSERT INTO assistant_turns (id, thread_id, run_id, mode, status, user_message)
         VALUES ('turn_w13_s3_next', $1, 'run_w13_s3_next', 'propose', 'queued', 'Next turn')`,
        [threadId],
      ),
    ).resolves.toBeTruthy();
  });

  it('[REQ-ai-support-013.S4] failAbandonedTurn closes a queued turn and is a no-op on already-terminal turns (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const store = new mods.AssistantTurnStore(t.pool, noPublish);
    const published: Array<{ type?: string; runId?: string }> = [];
    const publishEvent = async (e: { type?: string; runId?: string }) => {
      published.push(e);
    };

    const q = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w13_s4_q',
      turnId: 'turn_w13_s4_q',
      runId: 'run_w13_s4_q',
      proposalId: 'prop_w13_s4_q',
      turnStatus: 'queued',
      runStatus: 'queued',
    });
    await mods.failAbandonedTurn({ store, publishEvent }, q, 'Worker stalled');
    const qTurn = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [q.turnId],
    );
    expect(qTurn.rows[0]?.status).toBe('failed');
    expect((await runEventTypes(q.runId)).at(-1)).toBe('failed');
    expect(published.some((e) => e.type === 'failed' && e.runId === q.runId)).toBe(true);

    published.length = 0;
    for (const status of ['cancelled', 'completed'] as const) {
      const term = await seedAssistantBaseInPg(t.pool, {
        threadId: `thr_w13_s4_${status}`,
        turnId: `turn_w13_s4_${status}`,
        runId: `run_w13_s4_${status}`,
        proposalId: `prop_w13_s4_${status}`,
        turnStatus: status,
        runStatus: status,
      });
      const eventsBefore = await runEventTypes(term.runId);
      await mods.failAbandonedTurn({ store, publishEvent }, term, 'Worker stalled');
      const row = await t.pool.query<{ status: string }>(
        `SELECT status FROM assistant_turns WHERE id = $1`,
        [term.turnId],
      );
      expect(row.rows[0]?.status).toBe(status);
      expect(await runEventTypes(term.runId)).toEqual(eventsBefore);
    }
    expect(published).toHaveLength(0);
  });

  it('[REQ-ai-support-013.S5] worker read or claim error propagates cleanly without swallowing into a default (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const seeded = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w13_s5',
      turnId: 'turn_w13_s5',
      runId: 'run_w13_s5',
      proposalId: 'prop_w13_s5',
      turnStatus: 'queued',
      runStatus: 'queued',
    });
    const gatedStore = new mods.AssistantTurnStore(t.gatedPool, noPublish);
    const model = { generate: vi.fn(async () => ({})) };
    const injected = t.gate.failNext(
      (sql) => /update\s+assistant_turns\b/i.test(sql) || /select\b[\s\S]*assistant_turns/i.test(sql),
      'Transient claim DB error',
    );

    await expect(
      mods.handleAssistantTurnJob(
        { store: gatedStore, model },
        { data: { ...seeded, mode: 'propose', message: 'Claim error test' } },
      ),
    ).rejects.toThrow(/Transient claim DB error/);

    await injected.failed;
    expect(model.generate).not.toHaveBeenCalled();

    const store = new mods.AssistantTurnStore(t.pool, noPublish);
    await mods.failAbandonedTurn(
      { store, publishEvent: async () => {} },
      seeded,
      'Transient claim DB error',
    );
    const turnRow = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [seeded.turnId],
    );
    expect(turnRow.rows[0]?.status).toBe('failed');
  });
});
