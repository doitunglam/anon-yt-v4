import { test as base, expect } from '@playwright/test';
import pg from 'pg';
import { ChannelsApi } from './api.js';
import { e2eSlot } from './stack.js';

export interface E2eFixtures {
  /** Seeds and asserts channel data over the real API of the isolation slot. */
  channelsApi: ChannelsApi;
  /** Serializes this slot's tests on Postgres; the value itself is never used. */
  slotDatabaseLock: void;
}

/**
 * A Postgres advisory lock, keyed by the isolation slot's database prefix, that every web e2e test
 * takes before it touches the app.
 *
 * All spec files of a run share the one throwaway database `start-api.ts` creates, while Playwright
 * runs spec files in parallel workers. A journey that asserts on a whole collection — the channel
 * list or the playbook library — or that empties it before seeding, as the overview and Playbook
 * journeys do, would otherwise race another file's data. Holding one server-side lock makes the
 * journeys take turns; two isolation slots use different keys and never block each other.
 * `pg_advisory_lock` waits inside Postgres, so no test sleeps or polls, and the server releases the
 * lock by itself if a worker dies.
 */
function slotLockKey(databasePrefix: string): [number, number] {
  let hash = 0;
  for (const char of databasePrefix) {
    hash = (hash * 31 + char.charCodeAt(0)) % 2_147_483_647;
  }
  return [0x7a7a, hash];
}

/**
 * Fixtures for the web e2e layer (`apps/web/e2e/<journey>.spec.ts`): the real API, worker, and web
 * are already running on the isolation-slot ports (`playwright.config.ts`); tests seed their own
 * data over HTTP and drive the browser like the owner would.
 */
export const test = base.extend<E2eFixtures>({
  channelsApi: async ({ request }, use) => {
    await use(new ChannelsApi(request, e2eSlot().apiUrl));
  },

  slotDatabaseLock: [
    // An automatic fixture: it needs no other fixture, only the test's lifetime.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const slot = e2eSlot();
      const [high, low] = slotLockKey(slot.databasePrefix);
      const client = new pg.Client({ connectionString: slot.adminUrl });
      await client.connect();
      // A suite that cannot get its turn fails with a clear timeout instead of hanging forever.
      await client.query("SET statement_timeout = '180s'");
      try {
        await client.query('SELECT pg_advisory_lock($1, $2)', [high, low]);
        await use();
      } finally {
        await client.query('SELECT pg_advisory_unlock($1, $2)', [high, low]).catch(() => {
          // The session is ending; Postgres releases whatever it still holds.
        });
        await client.end();
      }
    },
    { auto: true },
  ],
});

export { expect };
