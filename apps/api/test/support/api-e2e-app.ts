import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ApiConfig } from '../../src/infrastructure/config.js';
import { loadConfig } from '../../src/infrastructure/config.js';
import type { Clock } from '../../src/domain/ports.js';
import { CLOCK } from '../../src/domain/ports.js';
import { AppModule } from '../../src/interface/app.module.js';
import { API_CONFIG } from '../../src/interface/tokens.js';
import { createTestDatabase, type TestDatabase } from '../../src/test/pg-test-db.js';

/**
 * A clock the test drives: every write is stamped with the instant the test chose, so an
 * ordering assertion never waits on the wall clock (docs/testing-guide.md §7).
 */
export class ControllableClock implements Clock {
  private current: Date;

  constructor(start: Date = new Date('2026-01-01T00:00:00.000Z')) {
    this.current = start;
  }

  now(): Date {
    return new Date(this.current);
  }

  /** Moves the clock forward, as if `ms` milliseconds had passed. */
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

/**
 * A booted Nest application plus the throwaway Postgres database it is wired to.
 * Nothing listens on a port: Supertest drives the app's own HTTP server.
 */
export interface ApiE2eApp {
  app: INestApplication;
  database: TestDatabase;
  clock: ControllableClock;
}

function throwawayDatabaseUrl(database: TestDatabase): string {
  const url = database.pool.options.connectionString;
  if (!url) {
    throw new Error('The throwaway test database has no connection string');
  }
  return url;
}

/**
 * Boots the real `AppModule` (`Test.createTestingModule(...).compile()` →
 * `createNestApplication()` → `app.init()`) against a fresh, migrated database.
 * Only the database URL and the clock are redirected; every other dependency (Redis, queue,
 * event bus) stays real and reads its isolated value from the environment (`REDIS_URL` of the
 * isolation slot).
 *
 * The database is dropped before this rejects, so a failure in `loadConfig`, `compile` or
 * `init` never leaves a throwaway database behind.
 */
export async function createApiE2eApp(): Promise<ApiE2eApp> {
  const database = await createTestDatabase();
  try {
    return await bootApp(database);
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
}

async function bootApp(database: TestDatabase): Promise<ApiE2eApp> {
  const config: ApiConfig = {
    ...loadConfig(),
    databaseUrl: throwawayDatabaseUrl(database),
  };
  const clock = new ControllableClock();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(API_CONFIG)
    .useValue(config)
    .overrideProvider(CLOCK)
    .useValue(clock)
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();

  return { app, database, clock };
}

/** Closes the app (which closes its pool, queue and event bus) and drops the database. */
export async function closeApiE2eApp(e2e: ApiE2eApp | undefined): Promise<void> {
  if (!e2e) return;
  try {
    await e2e.app.close();
  } finally {
    await e2e.database.close();
  }
}
