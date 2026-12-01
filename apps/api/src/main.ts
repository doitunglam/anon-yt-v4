import './infrastructure/telemetry.js';
import 'reflect-metadata';
import type { Server as HttpServer } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { JobsService } from './application/jobs.service.js';
import type { AssistantService } from './application/assistant.service.js';
import type { ApiConfig } from './infrastructure/config.js';
import { getLogger, shutdownTelemetry } from './infrastructure/telemetry.js';
import { AppModule } from './interface/app.module.js';
import { API_CONFIG, ASSISTANT_SERVICE, JOBS_SERVICE } from './interface/tokens.js';
import { attachOrpcWebSocket } from './interface/ws.adapter.js';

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
  const wss = attachOrpcWebSocket(httpServer, jobsService, assistantService, '/ws');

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
