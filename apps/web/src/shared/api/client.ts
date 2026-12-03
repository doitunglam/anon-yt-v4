import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';
import { contract, type AppContract } from '@aio/contract';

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
  const link = new OpenAPILink(contract, {
    url: baseUrl,
  });
  return createORPCClient<ApiClient>(link);
}

export function createOrpcUtils(client: ApiClient) {
  return createTanstackQueryUtils(client);
}

export type OrpcQueryUtils = ReturnType<typeof createOrpcUtils>;

export const apiClient: ApiClient = createApiClient();
export const orpc: OrpcQueryUtils = createOrpcUtils(apiClient);
