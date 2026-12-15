import { requireIsolationEnv } from '@aio/test-support';
import { loadConfig } from '../../src/config.js';
import { resetE2eQueues } from './queue-reset.js';

/**
 * Vitest global setup for the API e2e layer (`vitest.e2e.config.ts`). It runs once, in its own
 * scope, before the suite's first test file boots an app.
 *
 * Every e2e suite of an isolation slot shares one Redis database (docs/testing-guide.md §7), so a
 * job a previous suite left queued would be drained by the next suite's worker into ITS throwaway
 * database: the slot's queues are emptied here first.
 *
 * The isolation slot is required, never defaulted. Without `REDIS_URL` and `E2E_DB_PREFIX` the run
 * stops here, before it clears a queue or creates a database, with the exports it needs: an API e2e
 * run that fell back to a default would share another worker's Redis database and database prefix on
 * this machine. The connection is the one the app itself will use (`loadConfig().redisUrl`, the
 * environment the app reads), so the clear can never hit a different database than the suite's own;
 * `resetE2eQueues` refuses Redis db 0, the developer's own `pnpm dev` stack.
 */
export default async function globalSetup(): Promise<void> {
  requireIsolationEnv(['REDIS_URL', 'E2E_DB_PREFIX'], 'api e2e');
  await resetE2eQueues(loadConfig().redisUrl);
  console.log('[api-e2e] cleared the isolation slot queues');
}
