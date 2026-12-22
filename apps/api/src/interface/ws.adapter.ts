import type { Server as HttpServer } from 'node:http';
import { context, propagation, trace } from '@opentelemetry/api';
import { contract } from '@aio/contract';
import { implement } from '@orpc/server';
import { RPCHandler } from '@orpc/server/ws';
import { WebSocketServer } from 'ws';
import type { AssistantService } from '../application/assistant.service.js';
import type { JobsService } from '../application/jobs.service.js';
import { domainErrorInterceptor, mapDomainErrorsMiddleware } from './errors.js';

/** The procedures the single oRPC WebSocket serves (no Socket.IO, no `@WebSocketGateway`). */
export interface OrpcWsRouterDeps {
  jobsService: Pick<JobsService, 'cancelJob'>;
  assistantService?: Pick<AssistantService, 'streamRunEvents'>;
}

/**
 * The oRPC WebSocket router: every procedure that needs two-way or long-lived transport rides
 * this one stack (jobs.cancel, assistant.stream). It is built separately from the server so the
 * router itself is testable without opening a socket.
 */
export function buildOrpcWsRouter(deps: OrpcWsRouterDeps) {
  return {
    jobs: {
      cancel: implement(contract.jobs.cancel)
        .use(mapDomainErrorsMiddleware)
        .handler(({ input }) => deps.jobsService.cancelJob(input)),
    },
    ...(deps.assistantService
      ? {
          assistant: {
            // The assistant's live reply rides the same oRPC WebSocket as every other procedure
            // (REQ-ai-support-002 M2, N1).
            stream: implement(contract.assistant.stream)
              .use(mapDomainErrorsMiddleware)
              .handler(async function* ({ input, signal }) {
                return yield* deps.assistantService!.streamRunEvents(input, signal);
              }),
          },
        }
      : {}),
  };
}

export function attachOrpcWebSocket(
  httpServer: HttpServer,
  jobsService: JobsService,
  path = '/ws',
  heartbeatIntervalMs = 25_000,
  assistantService?: Pick<AssistantService, 'streamRunEvents'>,
): WebSocketServer {
  const wsRouter = buildOrpcWsRouter({ jobsService, assistantService });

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
