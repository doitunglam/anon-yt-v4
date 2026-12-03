import type { Server as HttpServer } from 'node:http';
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
): WebSocketServer {
  const wsRouter = {
    jobs: {
      cancel: implement(contract.jobs.cancel).handler(({ input }) => jobsService.cancelJob(input)),
    },
  };

  const handler = new RPCHandler(wsRouter, {
    interceptors: [domainErrorInterceptor],
  });
  const wss = new WebSocketServer({ server: httpServer, path });

  wss.on('connection', (ws) => {
    void handler.upgrade(ws);
  });

  return wss;
}
