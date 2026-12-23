import { dropRetiredTestDatabases } from './pg-test-db.js';

/**
 * Vitest global setup and teardown for the throwaway databases of `createWorkerTestDatabase()`.
 *
 * Teardown retires a test database by renaming it, because `DROP DATABASE` forces a cluster-wide
 * checkpoint (docs/testing-guide.md §7). The run's retired batch is dropped here at the end, once
 * every test process has exited, and the start of a run drops what a killed run left behind. Only
 * this slot's prefix is touched.
 */
export async function setup(): Promise<void> {
  await dropRetiredTestDatabases();
}

export async function teardown(): Promise<void> {
  await dropRetiredTestDatabases();
}
