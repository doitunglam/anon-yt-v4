import type { Server as HttpServer } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { JobsService } from './application/jobs.service.js';
import type { AssistantService } from './application/assistant.service.js';
import { loadConfig, type ApiConfig } from './config.js';
import { getLogger, initTelemetry, shutdownTelemetry } from './telemetry.js';

/**
 * The composition root (AGENTS.md → Layer Rules): `src/main.ts`, `src/app.module.ts`,
 * `src/config.ts`, and `src/telemetry.ts` are the only files that wire `infrastructure` into
 * `interface`.
 *
 * OTel instrumentation must be registered before any Nest/http module is evaluated. `loadConfig()`
 * reads only env + Zod (no Nest/http/pg modules), passes telemetry settings to `initTelemetry()`,
 * and every module with an import-time side effect (`reflect-metadata`, `@nestjs/core`, and the
 * modules it wires) is imported dynamically after it.
 */
const bootConfig = loadConfig();
initTelemetry({
  serviceName: bootConfig.serviceName,
  logLevel: bootConfig.logLevel,
  otlpEndpoint: bootConfig.otlpEndpoint,
  disabled: bootConfig.otelDisabled || bootConfig.testMode,
});

await import('reflect-metadata');
const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('./app.module.js');
const { API_CONFIG, ASSISTANT_SERVICE, JOBS_SERVICE } = await import('./interface/tokens.js');
const { attachOrpcWebSocket } = await import('./interface/ws.adapter.js');

async function bootstrap(): Promise<void> {
  const logger = getLogger();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get<ApiConfig>(API_CONFIG);

  // Serves the worker's rendered drafts at `/media/*` (REQ-video-017).
  app.useStaticAssets(config.mediaDir, { prefix: '/media/' });
  const jobsService = app.get<JobsService>(JOBS_SERVICE);

  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
  });

  app.enableShutdownHooks();

  const httpServer = app.getHttpServer() as HttpServer;
  const assistantService = app.get<AssistantService>(ASSISTANT_SERVICE);
  const wss = attachOrpcWebSocket(
    httpServer,
    jobsService,
    '/ws',
    config.wsHeartbeatIntervalMs,
    assistantService,
  );

  await app.listen(config.port);
  logger.info(
    { port: config.port, wsPath: '/ws', corsOrigins: config.corsOrigins },
    '[@aio/api] listening',
  );

  const shutdown = async () => {
    wss.close();
    await app.close();
    await shutdownTelemetry().catch(() => {});
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

await bootstrap();
