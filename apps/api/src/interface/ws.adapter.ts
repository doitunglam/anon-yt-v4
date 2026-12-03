import type { Server as HttpServer } from 'node:http';
import { context, propagation, trace } from '@opentelemetry/api';
import { contract } from '@aio/contract';
import { implement } from '@orpc/server';
import { RPCHandler } from '@orpc/server/ws';
import { WebSocketServer } from 'ws';
import type { JobsService } from '../application/jobs.service.js';
import { domainErrorInterceptor } from './errors.js';

export function attachOrpcWebSocket(
  httpServer: HttpServer,
  jobsService: JobsService,
  path = '/ws',
  heartbeatIntervalMs = 25_000,
): WebSocketServer {
  const wsRouter = {
    jobs: {
      cancel: implement(contract.jobs.cancel).handler(({ input }) => jobsService.cancelJob(input)),
    },
  };

  const handler = new RPCHandler(wsRouter, {
    interceptors: [
      ({ request, next }) => {
        const parent = propagation.extract(context.active(), request.headers);
        return context.with(parent, () =>
          trace.getTracer('aio-api').startActiveSpan('orpc.websocket', async (span) => {
            try {
              return await next();
            } finally {
              span.end();
            }
          }),
        );
      },
      domainErrorInterceptor,
    ],
  });
  const wss = new WebSocketServer({ server: httpServer, path });
  const awaitingPong = new WeakSet<object>();

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (awaitingPong.has(ws)) {
        ws.terminate();
      } else {
        awaitingPong.add(ws);
        ws.ping();
      }
    }
  }, heartbeatIntervalMs);
  wss.on('close', () => clearInterval(heartbeat));

  wss.on('connection', (ws) => {
    ws.on('pong', () => awaitingPong.delete(ws));
    void handler.upgrade(ws);
  });

  return wss;
}
