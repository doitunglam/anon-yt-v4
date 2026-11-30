import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './test/pg-test-db.js';
import { loadWorkerAssistantModules, seedAssistantBaseInPg } from './test/ai-support-harness.js';

let t: WorkerTestDatabase;

beforeAll(async () => {
  t = await createWorkerTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('AI Support worker Postgres CAS races & reliability (REQ-ai-support-011.S1..S3, REQ-ai-support-013)', () => {
  it('[REQ-ai-support-011.S1] owner cancelTurn commits while worker markTurnCompleted is held (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s1',
      turnId: 'turn_w11_s1',
      runId: 'run_w11_s1',
      proposalId: 'prop_w11_s1',
    });
    const store = new mods.AssistantTurnStore(t.gatedPool);
    const gate = t.gate.arm();

    const writePromise = store.markTurnCompleted?.({
      turnId,
      runId,
      replyText: 'Done',
      understoodRequest: { summary: 'Update channel', intent: 'channel.update', mode: 'propose' },
    });
    await gate.reached;
    await t.pool.query(`UPDATE assistant_turns SET status = 'cancelled' WHERE id = $1`, [turnId]);
    await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
    gate.release();

    await expect(writePromise).rejects.toThrow(/superseded/i);
    const row = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_turns WHERE id = $1`,
      [turnId],
    );
    expect(row.rows[0]?.status).toBe('cancelled');
  });

  it('[REQ-ai-support-011.S2] owner cancelTurn during in-flight model call aborts cleanly (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { threadId, turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s2',
      turnId: 'turn_w11_s2',
      runId: 'run_w11_s2',
      proposalId: 'prop_w11_s2',
    });
    const store = new mods.AssistantTurnStore(t.pool);
    const abortController = new AbortController();
    const model = {
      generate: vi.fn(async (_input: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
        await t.pool.query(`UPDATE assistant_turns SET status = 'cancelled' WHERE id = $1`, [
          turnId,
        ]);
        await t.pool.query(`UPDATE runs SET status = 'cancelled' WHERE id = $1`, [runId]);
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
  });

  it('[REQ-ai-support-011.S3] owner discardProposal commits while worker recordProposalAction is held (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { runId, proposalId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w11_s3',
      turnId: 'turn_w11_s3',
      runId: 'run_w11_s3',
      proposalId: 'prop_w11_s3',
    });
    const store = new mods.AssistantTurnStore(t.gatedPool);
    const gate = t.gate.arm();

    const writePromise = store.recordProposalAction?.({
      runId,
      proposalId,
      actionId: 'channel.update',
      label: 'Update channel',
      kind: 'quick-write',
    });
    await gate.reached;
    await t.pool.query(`UPDATE assistant_proposals SET status = 'discarded' WHERE id = $1`, [
      proposalId,
    ]);
    gate.release();

    await expect(writePromise).rejects.toThrow(/superseded/i);
    const row = await t.pool.query<{ status: string }>(
      `SELECT status FROM assistant_proposals WHERE id = $1`,
      [proposalId],
    );
    expect(row.rows[0]?.status).toBe('discarded');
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

    const store = new mods.AssistantTurnStore(t.pool);
    await store.markTurnCompleted?.({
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

    const gatedStore = new mods.AssistantTurnStore(t.gatedPool);
    t.gate.failNext((sql) => /update\s+runs\b/i.test(sql), 'Injected tx failure');
    await expect(
      gatedStore.markTurnFailed?.({ turnId: t2, runId: r2, error: 'Boom' }),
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
  });

  it('[REQ-ai-support-013.S2] redelivered assistant:turn job on terminal turn is a no-op (Postgres)', async () => {
    const mods = await loadWorkerAssistantModules();
    const { threadId, turnId, runId } = await seedAssistantBaseInPg(t.pool, {
      threadId: 'thr_w13_s2',
      turnId: 'turn_w13_s2',
      runId: 'run_w13_s2',
      proposalId: 'prop_w13_s2',
      turnStatus: 'completed',
      runStatus: 'completed',
    });
    const model = { generate: vi.fn(async () => ({})) };
    const store = new mods.AssistantTurnStore(t.pool);

    await mods.handleAssistantTurnJob(
      { store, model },
      { data: { threadId, turnId, runId, mode: 'propose', message: 'Redelivered' } },
    );

    expect(model.generate).not.toHaveBeenCalled();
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
    const store = new mods.AssistantTurnStore(t.pool);
    const published: unknown[] = [];

    await mods.failAbandonedTurn(
      {
        store,
        publishEvent: async (e: unknown) => {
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
    expect(published.length).toBeGreaterThanOrEqual(1);
  });
});
