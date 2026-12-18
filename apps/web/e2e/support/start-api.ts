import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { repoRoot, e2eSlot, stackEnv, type E2eSlot } from './stack.js';
import { createDatabase, dropDatabase, dropStaleDatabases } from './database.js';
import { resetE2eQueues } from './queue-reset.js';

/**
 * Playwright web server for the API (`playwright.config.ts`, name `api`).
 *
 * It owns the run's Postgres lifecycle: it drops leftovers of an earlier killed run, empties the
 * slot's queues, creates the run's `zz_<slot>_…` throwaway database, applies the committed Drizzle
 * migrations, boots the NestJS API on the isolation-slot port, and — once the API exits — drops the
 * database again. Playwright stops its web servers in reverse order, so the worker and the web app
 * are already gone when the drop runs and no connection pool is cut off mid-query.
 *
 * The queue clear belongs here, not only in the global setup: Playwright starts its web servers
 * before global setup, so a job a previous suite left queued could be drained by this run's worker
 * into the fresh database before any test starts. Clearing before the database exists removes that
 * window; the global setup clears again for a run that reuses a server.
 */

const slot = e2eSlot();
const env = { ...process.env, ...stackEnv(slot) };

function run(command: string, args: string[]): ChildProcess {
  return spawn(command, args, { cwd: repoRoot, env, stdio: 'inherit' });
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function migrate(): Promise<void> {
  const migration = run('pnpm', ['--filter', '@aio/api', 'db:migrate']);
  const code = await new Promise<number | null>((resolve) => {
    migration.once('error', (error) => {
      console.error('[web-e2e] could not start the migration script:', error);
      resolve(1);
    });
    migration.once('exit', (exitCode) => resolve(exitCode));
  });
  if (code !== 0) {
    throw new Error(`[web-e2e] database migration failed with exit code ${code ?? 'null'}`);
  }
}

async function prepareDatabase(current: E2eSlot): Promise<void> {
  const stale = await dropStaleDatabases(current);
  for (const name of stale) {
    console.log(`[web-e2e] dropped stale throwaway database ${name}`);
  }
  // Before the database exists, so a leftover job has nowhere to be drained into.
  await resetE2eQueues(current.redisUrl);
  await createDatabase(current);
  await migrate();
  console.log(`[web-e2e] created and migrated throwaway database ${current.databaseName}`);
}

async function main(): Promise<void> {
  await prepareDatabase(slot);

  const api = run('pnpm', ['--filter', '@aio/api', 'dev']);
  let cleaning = false;

  const cleanup = async (exitCode: number): Promise<void> => {
    if (cleaning) {
      return;
    }
    cleaning = true;
    await waitForExit(api, 15_000);
    try {
      await dropDatabase(slot);
      console.log(`[web-e2e] dropped throwaway database ${slot.databaseName}`);
    } catch (error) {
      console.error('[web-e2e] could not drop the throwaway database:', error);
    }
    process.exit(exitCode);
  };

  const stop = (signal: NodeJS.Signals) => {
    if (api.exitCode === null) {
      api.kill(signal);
    }
    void cleanup(0);
  };
  process.once('SIGTERM', () => stop('SIGTERM'));
  process.once('SIGINT', () => stop('SIGINT'));

  api.once('exit', (code) => {
    void cleanup(code ?? 1);
  });
  api.once('error', (error) => {
    console.error('[web-e2e] failed to start the API:', error);
    void cleanup(1);
  });
}

main().catch(async (error: unknown) => {
  console.error('[web-e2e] could not start the API stack:', error);
  await dropDatabase(slot).catch((dropError: unknown) => {
    console.error('[web-e2e] could not drop the throwaway database:', dropError);
  });
  process.exit(1);
});
