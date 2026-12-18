import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../testing/pg-test-db.js';
import { DrizzleAssistantRepository } from './drizzle-assistant.repository.js';

/**
 * `understood_request` on a turn's proposal (REQ-ai-support-003 M1, N1): the row `beginTurn` writes
 * carries the turn's own understood request — never the `intent: "pending"` placeholder — with the
 * owner's summary, the turn's mode and the selected item, on Drizzle and on the in-memory double.
 */

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const NOW = new Date('2026-12-01T00:00:00.000Z');
const selection = { kind: 'channel' as const, id: 'ch_003s1', title: 'Macro Watch' };
const message = 'Update Macro Watch description to focus on central bank liquidity';

describe('assistant proposal understood_request', () => {
  it('[REQ-ai-support-003.S1] the proposal beginTurn writes carries the turn understood request, not a placeholder (Postgres)', async () => {
    const repository = new DrizzleAssistantRepository(t.db);

    const started = await repository.beginTurn(
      {
        threadId: 'thr_003s1',
        turnId: 'turn_003s1',
        runId: 'run_003s1',
        traceId: 'trace_003s1',
        proposalId: 'prop_003s1',
        message,
        mode: 'propose',
        selection,
        createIfMissing: true,
      },
      NOW,
    );

    const expected = {
      summary: message,
      intent: 'channel.update',
      mode: 'propose',
      targetItem: selection,
    };
    expect(started.proposalId).toBe('prop_003s1');

    const stored = await t.pool.query<{ understood_request: unknown; status: string }>(
      `SELECT understood_request, status FROM assistant_proposals WHERE id = 'prop_003s1'`,
    );
    expect(stored.rows[0]?.understood_request).toEqual(expected);
    expect(stored.rows[0]?.status).toBe('open');

    // The read path answers the same request, so the panel renders what the row holds.
    const { proposals } = { proposals: await repository.listProposals('thr_003s1') };
    expect(proposals[0]?.understoodRequest).toEqual(expected);
  });

  it('[REQ-ai-support-003.N1] a yolo turn writes no proposal and leaves the placeholder behind entirely', async () => {
    const repository = new DrizzleAssistantRepository(t.db);

    const started = await repository.beginTurn(
      {
        threadId: 'thr_003n1',
        turnId: 'turn_003n1',
        runId: 'run_003n1',
        traceId: 'trace_003n1',
        proposalId: 'prop_never_used',
        message: 'Change the description',
        mode: 'yolo',
        selection,
        createIfMissing: true,
      },
      NOW,
    );

    expect(started.proposalId).toBeNull();
    const stored = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM assistant_proposals WHERE thread_id = 'thr_003n1'`,
    );
    expect(Number(stored.rows[0]?.count)).toBe(0);
    const placeholders = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM assistant_proposals
        WHERE understood_request->>'intent' = 'pending'`,
    );
    expect(Number(placeholders.rows[0]?.count)).toBe(0);
  });

  it('[REQ-ai-support-003.S1] a re-read of the same thread keeps the stored understood request unchanged', async () => {
    const repository = new DrizzleAssistantRepository(t.db);

    await repository.beginTurn(
      {
        threadId: 'thr_003s1_reread',
        turnId: 'turn_003s1_reread',
        runId: 'run_003s1_reread',
        traceId: 'trace_003s1_reread',
        proposalId: 'prop_003s1_reread',
        message: 'Start the series plan',
        mode: 'propose',
        createIfMissing: true,
      },
      NOW,
    );

    // No selection: the request still carries a non-empty summary and intent, and no targetItem.
    const listed = await repository.listProposals('thr_003s1_reread');
    expect(listed[0]?.understoodRequest).toEqual({
      summary: 'Start the series plan',
      intent: 'series.startPlan',
      mode: 'propose',
    });
    expect(listed[0]?.understoodRequest.summary.length).toBeGreaterThan(0);
    expect(listed[0]?.understoodRequest.intent).not.toBe('pending');
  });
});
