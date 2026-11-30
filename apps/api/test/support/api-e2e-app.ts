import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ApiConfig } from '../../src/infrastructure/config.js';
import { loadConfig } from '../../src/infrastructure/config.js';
import { AppModule } from '../../src/interface/app.module.js';
import { API_CONFIG } from '../../src/interface/tokens.js';
import { createTestDatabase, type TestDatabase } from '../../src/test/pg-test-db.js';

/**
 * A booted Nest application plus the throwaway Postgres database it is wired to.
 * Nothing listens on a port: Supertest drives the app's own HTTP server.
 */
export interface ApiE2eApp {
  app: INestApplication;
  database: TestDatabase;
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
 * Only the database URL is redirected; every other dependency (Redis, queue, event bus) stays real
 * and reads its isolated value from the environment (`REDIS_URL` of the isolation slot).
 */
export async function createApiE2eApp(): Promise<ApiE2eApp> {
  const database = await createTestDatabase();
  const config: ApiConfig = {
    ...loadConfig(),
    databaseUrl: throwawayDatabaseUrl(database),
  };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(API_CONFIG)
    .useValue(config)
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();

  return { app, database };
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
