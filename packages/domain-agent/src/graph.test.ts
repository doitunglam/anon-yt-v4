import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Command,
  GRAPH_VERSION,
  INTERRUPT,
  buildGraph,
  createPostgresCheckpointer,
  isInterrupted,
  type ApprovalRequest,
  type ManagedPostgresCheckpointer,
} from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const databaseUrl = process.env.DATABASE_URL;

async function isPostgresReachable(url: string | undefined): Promise<boolean> {
  if (!url) {
    return false;
  }
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 2000,
  });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

const pgReachable = await isPostgresReachable(databaseUrl);

if (!pgReachable) {
  console.warn(
    '[domain-agent test] Skipping Postgres checkpointer tests: DATABASE_URL is missing or unreachable.',
  );
}

describe.skipIf(!pgReachable)('domain-agent supervisor graph (Postgres checkpointer)', () => {
  let managed: ManagedPostgresCheckpointer;

  beforeAll(async () => {
    managed = createPostgresCheckpointer(databaseUrl!, 'langgraph');
    await managed.setup();
  });

  afterAll(async () => {
    await managed?.close();
  });

  it('runs researcher + word_count tool to interrupt, then resumes on a fresh graph instance to completion', async () => {
    const threadId = `test-run-${randomUUID()}`;
    const observedEvents: string[] = [];

    const graph1 = buildGraph(managed.checkpointer, {
      stepDelayMs: 0,
      observer: {
        onStep: ({ node }) => {
          observedEvents.push(`step:${node}`);
        },
        onToolCall: ({ toolName }) => {
          observedEvents.push(`tool.call:${toolName}`);
        },
        onToolResult: ({ toolName, ok }) => {
          observedEvents.push(`tool.result:${toolName}:${ok}`);
        },
        onMessageDelta: () => {
          observedEvents.push('message.delta');
        },
      },
    });

    const config = { configurable: { thread_id: threadId } };
    const pausedResult = await graph1.invoke(
      { prompt: 'Design a resilient job runner' },
      config,
    );

    expect(isInterrupted(pausedResult)).toBe(true);
    const interrupts = pausedResult[INTERRUPT] as Array<{ value: ApprovalRequest }>;
    expect(interrupts).toHaveLength(1);
    const approvalReq = interrupts[0]!.value;
    expect(approvalReq.graphVersion).toBe(GRAPH_VERSION);
    expect(approvalReq.wordCount).toBeGreaterThan(0);
    expect(approvalReq.summary).toContain('Design a resilient job runner');

    expect(observedEvents).toEqual([
      'step:supervisor',
      'step:researcher',
      'step:researcher.analyze',
      'message.delta',
      'step:researcher.word_count',
      'tool.call:word_count',
      'tool.result:word_count:true',
    ]);

    // Build a completely fresh graph instance against the same Postgres checkpointer
    // to prove durable checkpoint persistence across process restarts.
    const resumedEvents: string[] = [];
    const graph2 = buildGraph(managed.checkpointer, {
      stepDelayMs: 0,
      observer: {
        onStep: ({ node }) => {
          resumedEvents.push(`step:${node}`);
        },
        onMessageDelta: () => {
          resumedEvents.push('message.delta');
        },
      },
    });

    const completedResult = await graph2.invoke(
      new Command({ resume: { approved: true, note: 'Ship it!' } }),
      config,
    );

    expect(isInterrupted(completedResult)).toBe(false);
    expect(completedResult.outcome).toBe('completed');
    expect(completedResult.finalOutput).toContain('Design a resilient job runner');
    expect(completedResult.finalOutput).toContain('Ship it!');
    expect(resumedEvents).toEqual([
      'step:writer',
      'step:writer.draft',
      'message.delta',
    ]);
  });

  it('ends as rejected without running writer when approval is denied', async () => {
    const threadId = `test-reject-${randomUUID()}`;
    const graph = buildGraph(managed.checkpointer, { stepDelayMs: 0 });
    const config = { configurable: { thread_id: threadId } };

    const paused = await graph.invoke({ prompt: 'Test rejection path' }, config);
    expect(isInterrupted(paused)).toBe(true);

    const rejected = await graph.invoke(
      new Command({ resume: { approved: false, note: 'Not needed' } }),
      config,
    );

    expect(isInterrupted(rejected)).toBe(false);
    expect(rejected.outcome).toBe('rejected');
    expect(rejected.finalOutput).toBe('');
  });

  it('aborts cleanly when AbortSignal is triggered', async () => {
    const threadId = `test-abort-${randomUUID()}`;
    const controller = new AbortController();
    controller.abort('User cancelled');

    const graph = buildGraph(managed.checkpointer, { stepDelayMs: 0 });

    await expect(
      graph.invoke(
        { prompt: 'Should cancel immediately' },
        { configurable: { thread_id: threadId }, signal: controller.signal },
      ),
    ).rejects.toThrow(/User cancelled|Abort/);
  });
});
