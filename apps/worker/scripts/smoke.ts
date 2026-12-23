import {
  AGENT_JOBS_QUEUE,
  AgentEventSchema,
  parseRedisConnection,
  runEventsChannel,
  type AgentEvent,
} from '@aio/agent-events';
import { Queue } from 'bullmq';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import pg from 'pg';
import { loadConfig } from '../src/bootstrap/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(__dirname, '../../..');

function spawnWorker(workerId: string): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: workerDir,
      env: {
        ...process.env,
        WORKER_ID: workerId,
        WORKER_STEP_DELAY_MS: process.env.SMOKE_STEP_DELAY_MS ?? '200',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`Timed out waiting for ${workerId} to become ready`));
      }
    }, 15_000);

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      process.stdout.write(`  [${workerId}] ${text}`);
      if (!settled && text.includes('[worker] ready')) {
        settled = true;
        clearTimeout(timeout);
        resolve(child);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(`  [${workerId} err] ${chunk.toString()}`);
    });

    child.once('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`${workerId} exited before ready (code=${code}, signal=${signal})`));
      }
    });
  });
}

function stopWorker(child: ChildProcess, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.killed) {
      resolve();
      return;
    }

    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out waiting for ${label} to exit after SIGTERM`));
    }, 10_000);

    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      console.log(`[smoke] ${label} stopped cleanly (code=${code}, signal=${signal})`);
      resolve();
    });

    child.kill('SIGTERM');
  });
}

/** Applies the API's Drizzle migrations so `runs`/`run_events` exist (the tables the worker writes). */
function runMigrations(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['--filter', '@aio/api', 'db:migrate'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`db:migrate exited with code ${code ?? 'null'}`)),
    );
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  await runMigrations();

  const pool = new pg.Pool({ connectionString: config.databaseUrl });

  const queue = new Queue(AGENT_JOBS_QUEUE, {
    connection: parseRedisConnection(config.redisUrl),
  });
  const subscriber = new Redis(config.redisUrl);

  const runId = `smoke-${randomUUID().slice(0, 8)}`;
  const channel = runEventsChannel(runId);

  const receivedEvents: AgentEvent[] = [];
  let awaitingResolve: (() => void) | null = null;
  let completedResolve: (() => void) | null = null;

  const awaitingPromise = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Timed out waiting for awaiting_approval')),
      20_000,
    );
    awaitingResolve = () => {
      clearTimeout(timer);
      resolve();
    };
  });

  const completedPromise = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for completed')), 20_000);
    completedResolve = () => {
      clearTimeout(timer);
      resolve();
    };
  });

  subscriber.on('message', (_ch: string, raw: string) => {
    const event = AgentEventSchema.parse(JSON.parse(raw));
    receivedEvents.push(event);
    if (event.type === 'awaiting_approval') {
      awaitingResolve?.();
    } else if (event.type === 'completed') {
      completedResolve?.();
    }
  });

  await subscriber.subscribe(channel);

  let worker1: ChildProcess | null = null;
  let worker2: ChildProcess | null = null;

  try {
    console.log(`[smoke] starting worker-1 for runId=${runId}...`);
    worker1 = await spawnWorker('smoke-worker-1');

    console.log(`[smoke] enqueuing start job for runId=${runId}...`);
    await queue.add('start', {
      runId,
      prompt: 'Summarize resilient BullMQ and LangGraph pause/resume workflow',
    });

    console.log('[smoke] waiting for awaiting_approval...');
    await awaitingPromise;

    console.log('[smoke] killing worker-1 (SIGTERM) to simulate deploy/restart...');
    await stopWorker(worker1, 'smoke-worker-1');
    worker1 = null;

    console.log('[smoke] starting worker-2 after restart...');
    worker2 = await spawnWorker('smoke-worker-2');

    console.log(`[smoke] enqueuing resume job for runId=${runId}...`);
    await queue.add('resume', {
      runId,
      approved: true,
      note: 'Approved after worker restart',
    });

    console.log('[smoke] waiting for completed...');
    await completedPromise;

    const dbEvents = await pool.query<{
      seq: number;
      type: string;
      payload: Record<string, unknown>;
      trace_id: string;
      ts: Date;
    }>(
      `SELECT seq, type, payload, trace_id, ts
       FROM run_events
       WHERE run_id = $1
       ORDER BY seq ASC`,
      [runId],
    );

    const runRow = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM runs WHERE id = $1`,
      [runId],
    );

    console.log('\n=== FULL ORDERED EVENT LIST (Postgres run_events) ===');
    for (const row of dbEvents.rows) {
      const fullEvent = AgentEventSchema.parse({
        ...row.payload,
        runId,
        seq: row.seq,
        type: row.type,
        traceId: row.trace_id,
        ts: row.ts.toISOString(),
      });
      console.log(JSON.stringify(fullEvent));
    }

    const lastEvent = dbEvents.rows.at(-1);
    console.log(
      `\n[smoke] total events=${dbEvents.rows.length}, pubsub received=${receivedEvents.length}, final runs.status=${runRow.rows[0]?.status}, last event=${lastEvent?.type}`,
    );

    if (lastEvent?.type !== 'completed' || runRow.rows[0]?.status !== 'completed') {
      throw new Error('Smoke test did not end in completed state');
    }
  } finally {
    if (worker1) {
      await stopWorker(worker1, 'smoke-worker-1').catch(() => {});
    }
    if (worker2) {
      await stopWorker(worker2, 'smoke-worker-2').catch(() => {});
    }
    await subscriber.unsubscribe(channel).catch(() => {});
    await subscriber.quit().catch(() => {});
    await queue.close().catch(() => {});
    await pool.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error('[smoke] FAILED:', error);
  process.exit(1);
});
