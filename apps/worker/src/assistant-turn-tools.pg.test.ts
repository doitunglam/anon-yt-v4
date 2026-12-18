import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { loadConfig as loadWorkerConfig } from './bootstrap/config.js';
import { startAgentWorker, type AgentWorkerHandle } from './run/worker.js';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './testing/pg-test-db.js';

/**
 * The started worker's assistant turn against a real API, the run's Postgres and the slot's Redis —
 * wired the way `index.ts` wires it (`startAgentWorker`), never the handler called by hand.
 *
 * This file is the regression for the defect that made every AI Support journey red: the worker
 * built `handleAssistantTurnJob` without `executeTool`, so a real turn finished with its tool calls
 * unexecuted. A Propose turn left an `open` proposal with zero actions, a YOLO turn wrote nothing,
 * and Discard had nothing to discard (REQ-ai-support-005.S1, REQ-ai-support-007.S1). Starting the
 * worker here means deleting that wiring fails these tests again.
 *
 * The turn, its proposal and its `assistant:turn` job come from the API's own `sendMessage`, and
 * every assertion reads back over the API's own procedures, so queue → worker → graph → tool port →
 * catalogue → application service is all production code. The model is the deterministic
 * `FakeAssistantModel` default, so no paid provider is ever called.
 */

const here = dirname(fileURLToPath(import.meta.url));
const apiDir = resolve(here, '../../api');

let t: WorkerTestDatabase | undefined;
let api: ChildProcess | undefined;
let worker: AgentWorkerHandle | undefined;
let apiUrl = '';
let databaseUrl = '';
/**
 * The queue namespace this run owns. The slot's Redis server is shared with every other suite
 * `pnpm verify` runs at the same time (the API's UT suite enqueues `agent-jobs` onto the same key
 * space), so a worker started here would claim someone else's turn and leave this file's job
 * unclaimed. A per-run BullMQ prefix keeps one Redis database while giving every run its own queue.
 */
let queuePrefix = '';

/** A free localhost port for the API of this run (never the slot's or the developer's own port). */
async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`the API never answered ${baseUrl}/health`);
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      // Not listening yet: the API is still migrating and booting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function postJson<T>(path: string, body: unknown): Promise<{ status: number; body: T }> {
  const response = await fetch(`${apiUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
}

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`);
  if (!response.ok) throw new Error(`GET ${path} failed: ${response.status}`);
  return (await response.json()) as T;
}

async function createChannel(
  name: string,
  description: string,
): Promise<{ id: string; name: string }> {
  const created = await postJson<{ id: string; name: string }>('/channels', {
    requestId: crypto.randomUUID(),
    name,
    niche: 'finance',
    description,
  });
  if (created.status !== 200) throw new Error(`POST /channels failed: ${created.status}`);
  return created.body;
}

interface ThreadDetail {
  activeTurn: { id: string; status: string } | null;
  turns: Array<{ id: string; status: string; mode: string; proposalId: string | null }>;
  proposals: Array<{
    id: string;
    status: string;
    mode: string;
    actions: Array<{
      actionId: string;
      label: string;
      status: string;
      diff: Array<{ field: string; before: unknown; after: unknown }>;
    }>;
  }>;
}

/** Waits until the thread has no queued/running turn, then reads it back. */
async function awaitSettled(threadId: string, timeoutMs = 60_000): Promise<ThreadDetail> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const thread = await readJson<ThreadDetail>(`/assistant/threads/${threadId}`);
    if (thread.activeTurn === null) return thread;
    if (Date.now() > deadline) {
      throw new Error(`the assistant turn never settled: ${JSON.stringify(thread.activeTurn)}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

beforeAll(async () => {
  t = await createWorkerTestDatabase();
  databaseUrl = t.pool.options.connectionString as string;
  // One namespace per run, so two worktrees running this file at once never share a queue.
  queuePrefix = `test-assistant-tools-${randomUUID()}`;
  const apiPort = await freePort();
  apiUrl = `http://127.0.0.1:${apiPort}`;

  // The real API, on the run's throwaway database and the slot's Redis, as the stack boots it.
  api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      REDIS_URL: t.redisUrl,
      QUEUE_PREFIX: queuePrefix,
      API_PORT: String(apiPort),
      WEB_PORT: String(apiPort + 1),
      API_URL: apiUrl,
      MEDIA_DIR: resolve(here, '../../.tmp-media'),
      OTEL_SDK_DISABLED: 'true',
      LOG_LEVEL: 'silent',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth(apiUrl);

  // The worker under test: `startAgentWorker`, the same entry point `index.ts` uses.
  worker = await startAgentWorker(
    loadWorkerConfig({
      ...process.env,
      DATABASE_URL: databaseUrl,
      REDIS_URL: t.redisUrl,
      QUEUE_PREFIX: queuePrefix,
      API_URL: apiUrl,
      WORKER_STEP_DELAY_MS: '0',
      WORKER_ID: 'worker-assistant-tools',
      OTEL_SDK_DISABLED: 'true',
    }),
  );
}, 180_000);

afterAll(async () => {
  await worker?.close();
  if (api && api.exitCode === null) {
    api.kill('SIGTERM');
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        api?.kill('SIGKILL');
        done();
      }, 20_000);
      api?.once('exit', () => {
        clearTimeout(timer);
        done();
      });
    });
  }
  await t?.close();
}, 60_000);

describe('the started worker executes a turn’s tool calls through the API catalogue (REQ-ai-support-005.S1, REQ-ai-support-007.S1)', () => {
  it('[REQ-ai-support-005.S1] a Propose turn records the model’s tool call as one held proposal action with a diff and no domain write', async () => {
    const channel = await createChannel('Tool Propose', 'Old desc');
    const threadId = 'thr_worker_propose';
    const message = 'Update Tool Propose description to new value';

    const sent = await postJson<{ turnId: string; runId: string; proposalId: string | null }>(
      `/assistant/threads/${threadId}/messages`,
      {
        threadId,
        message,
        mode: 'propose',
        selection: { kind: 'channel', id: channel.id, title: channel.name },
      },
    );
    expect(sent.status).toBe(200);
    expect(sent.body.proposalId ?? '').toMatch(/^prop_/);

    const thread = await awaitSettled(threadId);
    expect(thread.turns.find((turn) => turn.id === sent.body.turnId)?.status).toBe('completed');

    // The defect: this proposal used to be `open` with `actions: []`.
    const proposal = thread.proposals.find((entry) => entry.id === sent.body.proposalId);
    expect(proposal?.status).toBe('open');
    expect(proposal?.actions).toHaveLength(1);
    expect(proposal?.actions[0]?.actionId).toBe('channel.update');
    expect(proposal?.actions[0]?.label).toBe('Update channel');
    expect(proposal?.actions[0]?.status).toBe('held');
    expect(proposal?.actions[0]?.diff).toEqual([
      { field: 'description', before: 'Old desc', after: `Understood: ${message}` },
    ]);

    // Propose writes nothing: the channel still holds the description it had (zero domain writes).
    const after = await readJson<{ description: string }>(`/channels/${channel.id}`);
    expect(after.description).toBe('Old desc');
  }, 60_000);

  it('[REQ-ai-support-007.S1] a YOLO turn performs the tool call through the API’s application service and records an applied card', async () => {
    const channel = await createChannel('Tool Yolo', 'Before YOLO');
    const threadId = 'thr_worker_yolo';

    const sent = await postJson<{ turnId: string; runId: string; proposalId: string | null }>(
      `/assistant/threads/${threadId}/messages`,
      {
        threadId,
        message: 'Change channel description to After YOLO',
        mode: 'yolo',
        selection: { kind: 'channel', id: channel.id, title: channel.name },
      },
    );
    expect(sent.status).toBe(200);

    const thread = await awaitSettled(threadId);
    expect(thread.turns.find((turn) => turn.id === sent.body.turnId)?.status).toBe('completed');

    // YOLO committed through `ChannelsService.update` before any approval existed.
    const after = await readJson<{ description: string }>(`/channels/${channel.id}`);
    expect(after.description).toBe('After YOLO');

    // The card the panel renders is the applied one, not an empty open proposal. A YOLO turn has no
    // proposal at send time: the catalogue creates the applied card when the tool runs.
    const proposal = thread.proposals.at(-1);
    expect(proposal?.mode).toBe('yolo');
    expect(proposal?.status).toBe('applied');
    expect(proposal?.actions).toHaveLength(1);
    expect(proposal?.actions[0]?.status).toBe('applied');
  }, 60_000);

  it('[REQ-ai-support-005.S3] a Propose turn stays discardable and a cancelled turn writes nothing', async () => {
    const channel = await createChannel('Tool Discard', 'Keep me');
    const threadId = 'thr_worker_discard';

    // ---- A Propose turn leaves one held action, which Discard can then drop.
    const proposed = await postJson<{ turnId: string; proposalId: string | null }>(
      `/assistant/threads/${threadId}/messages`,
      {
        threadId,
        message: 'Update Tool Discard description to throwaway text',
        mode: 'propose',
        selection: { kind: 'channel', id: channel.id, title: channel.name },
      },
    );
    const settled = await awaitSettled(threadId);
    expect(
      settled.proposals.find((entry) => entry.id === proposed.body.proposalId)?.actions,
    ).toHaveLength(1);

    const discarded = await postJson<{
      proposal: { status: string; actions: Array<{ status: string }> };
    }>(`/assistant/proposals/${proposed.body.proposalId}/discard`, {
      proposalId: proposed.body.proposalId,
    });
    expect(discarded.status).toBe(200);
    expect(discarded.body.proposal.status).toBe('discarded');
    expect(discarded.body.proposal.actions.map((action) => action.status)).toEqual(['discarded']);
    expect((await readJson<{ description: string }>(`/channels/${channel.id}`)).description).toBe(
      'Keep me',
    );

    // ---- A turn the owner cancels before the worker claims it writes nothing at all.
    const cancelled = await postJson<{ turnId: string }>(
      `/assistant/threads/${threadId}/messages`,
      {
        threadId,
        message: 'Update Tool Discard description to cancelled text',
        mode: 'propose',
        selection: { kind: 'channel', id: channel.id, title: channel.name },
      },
    );
    const cancel = await postJson<{ ok: true; turn: { status: string } }>(
      `/assistant/turns/${cancelled.body.turnId}/cancel`,
      { turnId: cancelled.body.turnId },
    );
    expect([200, 409]).toContain(cancel.status);

    const after = await awaitSettled(threadId);
    expect(after.turns.find((turn) => turn.id === cancelled.body.turnId)?.status).not.toBe(
      'completed',
    );
    expect((await readJson<{ description: string }>(`/channels/${channel.id}`)).description).toBe(
      'Keep me',
    );
  }, 90_000);

  /**
   * The composition itself (REQ-ai-support-013 M1, REQ-ai-support-002 M2): the store `worker.ts`
   * builds must publish through a real broker, never an inert default. The check subscribes to the
   * run's own Redis channel before the send, then waits for that channel to carry the turn's
   * `running` and terminal events — so it proves the wiring `startAgentWorker` performs, not the
   * store in isolation.
   */
  it('[REQ-ai-support-013.S1] the worker’s own store publishes its turn events to the run channel', async () => {
    const channel = await createChannel('Tool Publish', 'Watch me publish');
    const threadId = 'thr_worker_publish';

    const subscriber = new Redis(t.redisUrl);
    const types: string[] = [];
    try {
      // One subscription object collects every payload on this run's channel. The run id is not
      // known until the send answers, so the listener is attached by pattern: `run:<id>:events`.
      await subscriber.psubscribe('run:*:events');
      subscriber.on('pmessage', (_pattern, _channelName, payload) => {
        const event = JSON.parse(payload) as { runId?: string; type?: string };
        if (event.type) types.push(`${event.runId}:${event.type}`);
      });

      const sent = await postJson<{ turnId: string; runId: string }>(
        `/assistant/threads/${threadId}/messages`,
        {
          threadId,
          message: 'Update Tool Publish description to published text',
          mode: 'propose',
          selection: { kind: 'channel', id: channel.id, title: channel.name },
        },
      );
      expect(sent.status).toBe(200);

      // Waiting on the broker's own delivery, not on a clock and not on the thread read the panel
      // uses: the only way these arrive is the store publishing them.
      const wanted = [`${sent.body.runId}:running`, `${sent.body.runId}:completed`];
      await expect
        .poll(
          () => {
            const matching = types.filter((entry) => entry.startsWith(`${sent.body.runId}:`));
            return wanted.every((entry) => matching.includes(entry));
          },
          {
            message: `the worker never published ${wanted.join(', ')} on the run channel`,
            timeout: 25_000,
          },
        )
        .toBe(true);

      // The whole turn, in order: the store emitted the tool pair and the reply delta too, which a
      // store that only wrote to Postgres could never deliver (REQ-ai-support-002 M2).
      // The whole turn, in order. `queued` is the API's own committed event from `sendMessage`; the
      // rest are the worker's store: `running` at the claim, the `tool.call`/`tool.result` pair, the
      // reply delta, and the terminal event — none of which a store that only wrote to Postgres
      // could deliver (REQ-ai-support-002 M2).
      const published = types.filter((entry) => entry.startsWith(`${sent.body.runId}:`));
      expect(published).toEqual([
        `${sent.body.runId}:queued`,
        `${sent.body.runId}:running`,
        `${sent.body.runId}:tool.call`,
        `${sent.body.runId}:tool.result`,
        `${sent.body.runId}:message.delta`,
        `${sent.body.runId}:completed`,
      ]);
      expect(types.length).toBeGreaterThan(0);
    } finally {
      await subscriber.punsubscribe('run:*:events').catch(() => undefined);
      await subscriber.quit().catch(() => undefined);
    }
  }, 90_000);
});
