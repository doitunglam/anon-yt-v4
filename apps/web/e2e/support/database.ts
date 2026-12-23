import pg from 'pg';
import type { E2eSlot } from './stack.js';

/** A throwaway database name: `zz_<slot>_…`, created and dropped only under that slot prefix. */
const THROWAWAY_NAME = /^zz_[a-z0-9]+_[a-z0-9_]+$/;

/**
 * Guards every create/drop: a web e2e run may only ever touch its own throwaway database, never
 * the `app` database a developer or another slot is using.
 */
export function assertThrowawayName(databaseName: string): void {
  if (!THROWAWAY_NAME.test(databaseName)) {
    throw new Error(
      `Refusing to manage database "${databaseName}": web e2e may only create and drop throwaway databases named zz_<slot>_…`,
    );
  }
}

async function withAdminClient<T>(
  adminUrl: string,
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Creates the run's throwaway database when it does not exist yet. */
export async function createDatabase(slot: E2eSlot): Promise<void> {
  assertThrowawayName(slot.databaseName);
  await withAdminClient(slot.adminUrl, async (client) => {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      slot.databaseName,
    ]);
    if (existing.rowCount === 0) {
      await client.query(`CREATE DATABASE "${slot.databaseName}"`);
    }
  });
}

/** Drops the run's throwaway database, disconnecting whatever still holds it. */
export async function dropDatabase(slot: E2eSlot): Promise<void> {
  assertThrowawayName(slot.databaseName);
  await withAdminClient(slot.adminUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${slot.databaseName}" WITH (FORCE)`);
  });
}

/**
 * Drops throwaway databases left behind by a run that was killed before its cleanup. The run's
 * process id is part of the name: a database whose owning process is still alive, or that still has
 * a connection on it, belongs to a run that is still going and is left alone.
 */
export async function dropStaleDatabases(slot: E2eSlot): Promise<string[]> {
  const isProcessAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  return withAdminClient(slot.adminUrl, async (client) => {
    const { rows } = await client.query<{ datname: string }>(
      `SELECT d.datname
         FROM pg_database d
        WHERE d.datname LIKE $1
          AND NOT EXISTS (
            SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname
          )
        ORDER BY d.datname`,
      [`${slot.databasePrefix}web_e2e_%`],
    );
    const dropped: string[] = [];
    for (const { datname } of rows) {
      const owner = /^zz_[a-z0-9]+_web_e2e_(\d+)_/.exec(datname);
      if (owner && isProcessAlive(Number(owner[1]))) {
        continue;
      }
      await client.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
      dropped.push(datname);
    }
    return dropped;
  });
}
