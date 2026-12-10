import { createORPCClient, type ClientLink } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { RPCLink } from '@orpc/client/websocket';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';
import { contract, type AppContract } from '@aio/contract';
import { traceApiCall } from '../telemetry';

export type ApiClient = ContractRouterClient<AppContract>;

export function getApiBaseUrl(): string {
  const configured = import.meta.env?.VITE_API_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  if (typeof globalThis.location !== 'undefined') return globalThis.location.origin;
  throw new Error('VITE_API_URL must be configured outside a browser');
}

export function createApiClient(baseUrl: string = getApiBaseUrl()): ApiClient {
  const httpLink = new OpenAPILink(contract, {
    url: baseUrl,
    headers: ({ context }) => context.traceHeaders ?? {},
    fetch: (request, init) =>
      globalThis.fetch(request, {
        ...init,
        ...(typeof document !== 'undefined' && document.visibilityState === 'hidden'
          ? { keepalive: true }
          : {}),
      }),
  });
  let socket: WebSocket | undefined;
  let wsLink: RPCLink<Record<string, unknown>> | undefined;
  const link: ClientLink<Record<string, unknown>> = {
    call(path, input, options) {
      return traceApiCall(path.join('.'), (traceHeaders) => {
        if (path[0] === 'jobs' && path[1] === 'cancel') {
          if (!socket || socket.readyState >= WebSocket.CLOSING) {
            const url = new URL('/ws', baseUrl);
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
            socket = new WebSocket(url);
            wsLink = new RPCLink({
              websocket: socket,
              headers: ({ context }) => context.traceHeaders as Record<string, string>,
            });
          }
          return wsLink!.call(path, input, {
            ...options,
            context: { ...options.context, traceHeaders },
          });
        }
        return httpLink.call(path, input, {
          ...options,
          context: { ...options.context, traceHeaders },
        });
      });
    },
  };
  return createORPCClient<ApiClient>(link);
}

export function createOrpcUtils(client: ApiClient) {
  return createTanstackQueryUtils(client);
}

export type OrpcQueryUtils = ReturnType<typeof createOrpcUtils>;

export const apiClient: ApiClient = createApiClient();
export const orpc: OrpcQueryUtils = createOrpcUtils(apiClient);
