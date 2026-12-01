import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { ApiConfig } from '../../src/infrastructure/config.js';
import { loadConfig } from '../../src/infrastructure/config.js';
import { CLOCK } from '../../src/domain/ports.js';
import { AppModule } from '../../src/interface/app.module.js';
import { API_CONFIG } from '../../src/interface/tokens.js';
import { createTestDatabase, type TestDatabase } from '../../src/test/pg-test-db.js';
import { ControllableClock } from './api-e2e-app.js';

/**
 * A booted app that serves rendered media, plus the throwaway database behind it.
 * `mediaDir` is the directory the API answers under `/media/*`.
 */
export interface MediaE2eApp {
  app: INestApplication;
  database: TestDatabase;
  clock: ControllableClock;
  mediaDir: string;
}

/** Writes one file under the served media directory and answers its `/media/<path>` URL. */
export function writeMedia(dir: string, relativePath: string, bytes: string): string {
  const target = join(dir, relativePath);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, bytes);
  return `/media/${relativePath}`;
}

/**
 * Boots the real `AppModule` the way `src/main.ts` does for static media: the application is
 * created as a `NestExpressApplication` and `useStaticAssets(mediaDir, { prefix: '/media/' })` is
 * mounted BEFORE `init()`, so the static handler sits in front of the router's not-found response
 * exactly as it does in production (REQ-video-017: "API serves `MEDIA_DIR` at `/media/*`").
 *
 * The shared `createApiE2eApp()` harness cannot do this: it initialises the app itself, and a
 * static handler mounted after `init()` is never reached. Nothing else differs — the same
 * throwaway database, the same controllable clock, the same real Redis and queue.
 */
export async function createMediaE2eApp(mediaDir: string): Promise<MediaE2eApp> {
  const database = await createTestDatabase();
  try {
    const databaseUrl = database.pool.options.connectionString;
    if (!databaseUrl) throw new Error('The throwaway test database has no connection string');
    const config: ApiConfig = { ...loadConfig(), databaseUrl, mediaDir };
    const clock = new ControllableClock();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(API_CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useStaticAssets(mediaDir, { prefix: '/media/' });
    await app.init();
    mkdirSync(mediaDir, { recursive: true });
    return { app, database, clock, mediaDir };
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
}

/** Closes the app (pool, queue and event bus) and drops the throwaway database. */
export async function closeMediaE2eApp(e2e: MediaE2eApp | undefined): Promise<void> {
  if (!e2e) return;
  try {
    await e2e.app.close();
  } finally {
    await e2e.database.close();
  }
}
