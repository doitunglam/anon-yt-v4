import { EventEmitter } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobsService } from '../application/jobs.service.js';
import { attachOrpcWebSocket } from './ws.adapter.js';

describe('WebSocket heartbeat', () => {
  afterEach(() => vi.useRealTimers());

  it('[SKEL] pings idle peers, retains responsive peers, and terminates peers missing a pong', async () => {
    vi.useFakeTimers();
    const httpServer = createServer();
    const wss = attachOrpcWebSocket(httpServer, {} as JobsService, '/ws', 25_000);
    const responsive = Object.assign(new EventEmitter(), {
      ping: vi.fn(),
      terminate: vi.fn(),
      addEventListener: vi.fn(),
    });
    const silent = Object.assign(new EventEmitter(), {
      ping: vi.fn(),
      terminate: vi.fn(),
      addEventListener: vi.fn(),
    });
    wss.clients.add(responsive as unknown as WebSocket);
    wss.clients.add(silent as unknown as WebSocket);
    wss.emit('connection', responsive as unknown as WebSocket, {} as IncomingMessage);
    wss.emit('connection', silent as unknown as WebSocket, {} as IncomingMessage);

    await vi.advanceTimersByTimeAsync(25_000);
    expect(responsive.ping).toHaveBeenCalledTimes(1);
    expect(silent.ping).toHaveBeenCalledTimes(1);
    responsive.emit('pong');
    await vi.advanceTimersByTimeAsync(25_000);
    expect(responsive.ping).toHaveBeenCalledTimes(2);
    expect(responsive.terminate).not.toHaveBeenCalled();
    expect(silent.terminate).toHaveBeenCalledTimes(1);
    wss.clients.clear();
    wss.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
