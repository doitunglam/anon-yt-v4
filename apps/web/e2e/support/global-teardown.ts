import { e2eSlot } from './stack.js';
import { dropStaleDatabases } from './database.js';

/**
 * Playwright global teardown: safety net for the Postgres lifecycle the `api` web server owns
 * (`start-api.ts`). It sweeps throwaway databases left by earlier killed runs; Playwright already
 * stopped every server it started, in reverse order, before this hook runs.
 */
export default async function globalTeardown(): Promise<void> {
  const dropped = await dropStaleDatabases(e2eSlot());
  for (const name of dropped) {
    console.log(`[web-e2e] dropped leftover throwaway database ${name}`);
  }
}
