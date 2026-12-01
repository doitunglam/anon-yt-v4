import type { Server as HttpServer } from 'node:http';
import { contract } from '@aio/contract';
import { implement } from '@orpc/server';
import { RPCHandler } from '@orpc/server/ws';
import { WebSocketServer } from 'ws';
import type { AssistantService } from '../application/assistant.service.js';
import type { JobsService } from '../application/jobs.service.js';
import { rethrowAsOrpcError } from './errors.js';

/** The procedures the single oRPC WebSocket serves (no Socket.IO, no `@WebSocketGateway`). */
export interface OrpcWsRouterDeps {
  jobsService: Pick<JobsService, 'cancelJob'>;
  assistantService: Pick<AssistantService, 'streamRunEvents'>;
}

/**
 * The oRPC WebSocket router: every procedure that needs two-way or long-lived transport rides
 * this one stack (jobs.cancel, assistant.stream). It is built separately from the server so the
 * router itself is testable without opening a socket.
 */
export function buildOrpcWsRouter(deps: OrpcWsRouterDeps) {
  return {
    jobs: {
      cancel: implement(contract.jobs.cancel).handler(async ({ input }) => {
        try {
          return await deps.jobsService.cancelJob(input);
        } catch (error) {
          rethrowAsOrpcError(error);
        }
      }),
    },
    assistant: {
      // The assistant's live reply rides the same oRPC WebSocket as every other procedure
      // (REQ-ai-support-002 M2, N1).
      stream: implement(contract.assistant.stream).handler(async function* ({ input, signal }) {
        try {
          return yield* deps.assistantService.streamRunEvents(input, signal);
        } catch (error) {
          rethrowAsOrpcError(error);
        }
      }),
    },
  };
}

export function attachOrpcWebSocket(
  httpServer: HttpServer,
  jobsService: JobsService,
  assistantService: AssistantService,
  path = '/ws',
): WebSocketServer {
  const handler = new RPCHandler(buildOrpcWsRouter({ jobsService, assistantService }));
  const wss = new WebSocketServer({ server: httpServer, path });

  wss.on('connection', (ws) => {
    void handler.upgrade(ws);
  });

  return wss;
}
