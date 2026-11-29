import 'reflect-metadata';
import type { Server as HttpServer } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { JobsService } from './application/jobs.service.js';
import type { ApiConfig } from './infrastructure/config.js';
import { AppModule } from './interface/app.module.js';
import { API_CONFIG, JOBS_SERVICE } from './interface/tokens.js';
import { attachOrpcWebSocket } from './interface/ws.adapter.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ApiConfig>(API_CONFIG);
  const jobsService = app.get<JobsService>(JOBS_SERVICE);

  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
  });

  app.enableShutdownHooks();

  const httpServer = app.getHttpServer() as HttpServer;
  const wss = attachOrpcWebSocket(httpServer, jobsService, '/ws');

  await app.listen(config.port);
  console.log(
    `[@aio/api] listening on http://127.0.0.1:${config.port} (ws: /ws, cors: ${config.corsOrigins.join(', ')})`,
  );

  const shutdown = async () => {
    wss.close();
    await app.close();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

await bootstrap();
