import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config.js';
import { startAgentWorker, type AgentWorkerHandle } from './worker.js';
import { createWorkerTestDatabase, type WorkerTestDatabase } from './test/pg-test-db.js';

/**
 * The assistant turn end to end, booted the way production boots it: the real API on a slot port,
 * and the worker through `startAgentWorker` (`worker.ts`) — not the handler called by hand.
 *
 * This is the regression the defect left open: `startAgentWorker` built `handleAssistantTurnJob`
 * without `executeTool`, so a real turn finished with its tool calls unexecuted — a Propose turn
 * produced an `open` proposal with zero actions, a YOLO turn wrote nothing, and Discard had nothing
 * to discard (REQ-ai-support-005.S1, REQ-ai-support-007.S1). Because the worker is started here the
 * way `index.ts` starts it, removing that wiring fails these tests again.
 *
 * The turn, its proposal and its `assistant:turn` job are created by the API's own `sendMessage`, and
 * every assertion reads back over the API's own procedures, so the whole path — queue → worker →
 * graph → tool port → catalogue → application service — is production code. The model is the
 * deterministic `FakeAssistantModel` default, so nothing here calls a paid provider.
 */

const here = dirname(fileURLToPath(import.meta.url));
const apiDir = resolve(here, '../../api');

let t: WorkerTestDatabase | undefined;
let api: ChildProcess | undefined;
let worker: AgentWorkerHandle | undefined;
let apiUrl = '';
let databaseUrl = '';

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

async function waitForHealth(baseUrl: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (Date.now() > deadline) {
      throw new Error(`the API never answered ${baseUrl}/health`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      // Not listening yet: the API is still migrating/booting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Sends one owner message over the API's own contract procedure. */
async function sendMessage(input: {
  threadId: string;
  message: string;
  mode: 'propose' | 'yolo';
  selection?: { kind: 'channel'; id: string; title: string };
}): Promise<{ turnId: string; runId: string; proposalId: string | null }> {
  const response = await fetch(`${apiUrl}/assistant/threads/${input.threadId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      threadId: input.threadId,
      message: input.message,
      mode: input.mode,
      ...(input.selection ? { selection: input.selection } : {}),
    }),
  });
  if (!response.ok) {
    throw new Error(`sendMessage failed: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as { turnId: string; runId: string; proposalId: string | null };
}

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`);
  if (!response.ok) throw new Error(`GET ${path} failed: ${response.status}`);
  return (await response.json()) as T;
}

async function createChannel(name: string, description: string): Promise<{ id: string; name: string }> {
  const response = await fetch(`${apiUrl}/channels`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: crypto.randomUUID(), name, niche: 'finance', description }),
  });
  if (!response.ok) throw new Error(`POST /channels failed: ${response.status}`);
  return (await response.json()) as { id: string; name: string };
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
  const apiPort = await freePort();
  apiUrl = `http://127.0.0.1:${apiPort}`;

  // The real API, on the run's throwaway database and the slot's Redis, exactly as the stack boots it.
  api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      REDIS_URL: t.redisUrl,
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

    const sent = await sendMessage({
      threadId,
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: channel.name },
    });
    expect(sent.proposalId ?? '').toMatch(/^prop_/);

    const thread = await awaitSettled(threadId);
    const turn = thread.turns.find((candidate) => candidate.id === sent.turnId);
    expect(turn?.status).toBe('completed');

    // The defect: this proposal used to be `open` with `actions: []`.
    const proposal = thread.proposals.find((candidate) => candidate.id === sent.proposalId);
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

    const sent = await sendMessage({
      threadId,
      message: 'Change channel description to After YOLO',
      mode: 'yolo',
      selection: { kind: 'channel', id: channel.id, title: channel.name },
    });

    const thread = await awaitSettled(threadId);
    const turn = thread.turns.find((candidate) => candidate.id === sent.turnId);
    expect(turn?.status).toBe('completed');

    // YOLO committed through `ChannelsService.update` before any approval existed.
    const after = await readJson<{ description: string }>(`/channels/${channel.id}`);
    expect(after.description).toBe('After YOLO');

    // And the card the panel renders is the applied one, not an empty open proposal. A YOLO turn
    // has no proposal at send time: the catalogue creates the applied card when the tool runs.
    const proposal = thread.proposals.at(-1);
    expect(proposal?.mode).toBe('yolo');
    expect(proposal?.status).toBe('applied');
    expect(proposal?.actions).toHaveLength(1);
    expect(proposal?.actions[0]?.status).toBe('applied');
  }, 60_000);
});
