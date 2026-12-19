import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { RPCLink } from '@orpc/client/websocket';
import type { AgentEvent, AppContract } from '@aio/contract';
import { getApiBaseUrl } from './client';

/**
 * The one oRPC WebSocket the assistant streams over (REQ-ai-support-002 M2, N1).
 *
 * The REST client in `./client` speaks OpenAPI over HTTP, which cannot carry a two-way stream. Live
 * assistant events ride the same oRPC WebSocket stack the API already exposes on `/ws` — never a
 * second stack such as Socket.IO or a Nest `@WebSocketGateway`.
 *
 * One call opens one socket and closes it when the stream ends, so a dropped connection is always
 * followed by a *new* socket: the caller reconnects from the last applied `seq` (`afterSeq`) instead
 * of resuming a dead one.
 */

/** `http(s)://host:port` → `ws(s)://host:port/ws`, the API's oRPC WebSocket route. */
export function assistantWebSocketUrl(baseUrl: string = getApiBaseUrl()): string {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  url.search = '';
  url.hash = '';
  return url.toString();
}

export interface AssistantStreamPort {
  stream(
    input: { runId: string; afterSeq?: number },
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<AgentEvent>>;
}

/** Closes the socket however the consumer leaves the iterator (done, throw, or early return). */
async function* closeWhenDone(
  iterator: AsyncIterable<AgentEvent>,
  socket: WebSocket,
): AsyncGenerator<AgentEvent> {
  try {
    for await (const event of iterator) yield event;
  } finally {
    // `close()` on an already-closed socket is a no-op, so an aborted call is safe too.
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close(1000, 'assistant stream finished');
    }
  }
}

/**
 * Builds the assistant stream port over a fresh WebSocket per call. `openSocket` is injectable so a
 * test (or a host with its own connection policy) can supply the transport.
 */
export function createAssistantStreamPort(
  options: { openSocket?: () => WebSocket } = {},
): AssistantStreamPort {
  const openSocket = options.openSocket ?? (() => new WebSocket(assistantWebSocketUrl()));

  return {
    async stream(input, callOptions = {}) {
      const socket = openSocket();
      const link = new RPCLink({ websocket: socket });
      const client = createORPCClient<ContractRouterClient<AppContract>>(link);

      let iterator: AsyncIterable<AgentEvent>;
      try {
        iterator = await client.assistant.stream(
          input,
          callOptions.signal ? { signal: callOptions.signal } : {},
        );
      } catch (error) {
        // A refused call never reaches the consumer, so the socket it opened is closed here.
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close(1011, 'assistant stream refused');
        }
        throw error;
      }

      return closeWhenDone(iterator, socket);
    },
  };
}

export const assistantStreamPort: AssistantStreamPort = createAssistantStreamPort();
