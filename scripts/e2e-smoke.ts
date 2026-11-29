import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface AgentEvent {
  runId: string;
  seq: number;
  traceId: string;
  ts: string;
  type: string;
  [key: string]: unknown;
}

function loadRootEnv(): void {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) {
    return;
  }
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function getApiBaseUrl(): string {
  if (process.env.API_URL) {
    return process.env.API_URL.replace(/\/+$/, '');
  }
  if (process.env.API_PORT) {
    return `http://127.0.0.1:${process.env.API_PORT}`;
  }
  throw new Error('Missing API_URL or API_PORT in environment/.env');
}

async function httpJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status} ${response.statusText} for ${url}: ${text}`,
    );
  }
  return JSON.parse(text) as T;
}

async function* readSseEvents(
  url: string,
  signal: AbortSignal,
): AsyncGenerator<AgentEvent, void, void> {
  const response = await fetch(url, {
    headers: {
      accept: 'text/event-stream',
    },
    signal,
  });

  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `SSE failed (${response.status} ${response.statusText}) for ${url}: ${body}`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let boundaryIdx = buffer.indexOf('\n\n');
      while (boundaryIdx !== -1) {
        const rawFrame = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        boundaryIdx = buffer.indexOf('\n\n');

        const dataLines: string[] = [];
        for (const rawLine of rawFrame.split(/\r?\n/)) {
          if (!rawLine || rawLine.startsWith(':')) {
            continue;
          }
          if (rawLine.startsWith('data:')) {
            dataLines.push(rawLine.slice(5).trimStart());
          }
        }

        if (dataLines.length === 0) {
          continue;
        }

        const payload = dataLines.join('\n');
        const parsed = JSON.parse(payload) as AgentEvent;
        if (parsed && typeof parsed.type === 'string') {
          yield parsed;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function runApproveScenario(apiUrl: string): Promise<void> {
  console.log('\n=== Scenario 1: Create -> SSE -> Approve -> Completed ===');
  const created = await httpJson<{ runId: string }>(`${apiUrl}/jobs`, {
    method: 'POST',
    body: JSON.stringify({
      prompt: 'Summarize the local walking skeleton architecture for smoke test.',
    }),
  });
  const { runId } = created;
  assert.ok(runId, 'expected non-empty runId');
  console.log(`[scenario-1] created runId=${runId}`);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort('Scenario 1 timeout'), 60_000);
  const seenEvents: AgentEvent[] = [];
  let approvedSent = false;

  try {
    for await (const event of readSseEvents(
      `${apiUrl}/jobs/${encodeURIComponent(runId)}/events`,
      controller.signal,
    )) {
      seenEvents.push(event);
      console.log(
        `[scenario-1] event seq=${event.seq} type=${event.type} traceId=${event.traceId}`,
      );

      if (event.type === 'awaiting_approval' && !approvedSent) {
        approvedSent = true;
        console.log(`[scenario-1] approving runId=${runId}`);
        const approveRes = await httpJson<{ ok: boolean }>(
          `${apiUrl}/jobs/${encodeURIComponent(runId)}/approve`,
          {
            method: 'POST',
            body: JSON.stringify({
              approved: true,
              note: 'Approved by e2e-smoke.ts',
            }),
          },
        );
        assert.equal(approveRes.ok, true, 'expected approve response ok=true');
      }
    }
  } finally {
    clearTimeout(timeout);
  }

  assert.ok(approvedSent, 'expected to reach awaiting_approval');
  const finalEvent = seenEvents.at(-1);
  assert.ok(finalEvent, 'expected at least one SSE event');
  assert.equal(
    finalEvent.type,
    'completed',
    `expected final event to be completed, got ${finalEvent.type}`,
  );
  console.log(
    `[scenario-1] PASS: final event=${finalEvent.type} (total events=${seenEvents.length})`,
  );
}

async function runCancelScenario(apiUrl: string): Promise<void> {
  console.log('\n=== Scenario 2: Create -> SSE -> Cancel -> Cancelled ===');
  const created = await httpJson<{ runId: string }>(`${apiUrl}/jobs`, {
    method: 'POST',
    body: JSON.stringify({
      prompt: 'Run a job that will be cancelled mid-flight by smoke test.',
    }),
  });
  const { runId } = created;
  assert.ok(runId, 'expected non-empty runId');
  console.log(`[scenario-2] created runId=${runId}`);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort('Scenario 2 timeout'), 60_000);
  const seenEvents: AgentEvent[] = [];
  let cancelSent = false;

  try {
    for await (const event of readSseEvents(
      `${apiUrl}/jobs/${encodeURIComponent(runId)}/events`,
      controller.signal,
    )) {
      seenEvents.push(event);
      console.log(
        `[scenario-2] event seq=${event.seq} type=${event.type} traceId=${event.traceId}`,
      );

      if (
        !cancelSent &&
        (event.type === 'running' ||
          event.type === 'step' ||
          event.type === 'awaiting_approval')
      ) {
        cancelSent = true;
        console.log(`[scenario-2] cancelling runId=${runId} at event=${event.type}`);
        const cancelRes = await httpJson<{ ok: boolean }>(
          `${apiUrl}/jobs/${encodeURIComponent(runId)}/cancel`,
          {
            method: 'POST',
            body: JSON.stringify({}),
          },
        );
        assert.equal(cancelRes.ok, true, 'expected cancel response ok=true');
      }
    }
  } finally {
    clearTimeout(timeout);
  }

  assert.ok(cancelSent, 'expected to send cancel');
  const finalEvent = seenEvents.at(-1);
  assert.ok(finalEvent, 'expected at least one SSE event');
  assert.equal(
    finalEvent.type,
    'cancelled',
    `expected final event to be cancelled, got ${finalEvent.type}`,
  );
  console.log(
    `[scenario-2] PASS: final event=${finalEvent.type} (total events=${seenEvents.length})`,
  );
}

async function main(): Promise<void> {
  loadRootEnv();
  const apiUrl = getApiBaseUrl();

  const health = await httpJson<{ status: string; version: string }>(
    `${apiUrl}/health`,
  );
  assert.equal(health.status, 'ok', `expected API health ok, got ${health.status}`);
  console.log(`[smoke] API healthy at ${apiUrl} (version=${health.version})`);

  await runApproveScenario(apiUrl);
  await runCancelScenario(apiUrl);

  console.log('\n[smoke] ALL SCENARIOS PASSED');
}

main().catch((error) => {
  console.error('[smoke] FAILED:', error);
  process.exit(1);
});
