export {
  apiClient,
  createApiClient,
  createOrpcUtils,
  getApiBaseUrl,
  orpc,
  type ApiClient,
  type OrpcQueryUtils,
} from './client';
export { ApiProvider, useApi, type ApiContextValue, type ApiProviderProps } from './ApiProvider';
export {
  assistantStreamPort,
  assistantWebSocketUrl,
  createAssistantStreamPort,
  type AssistantStreamPort,
} from './assistant-stream';
export { useChannelCache } from './useChannelCache';
export { useNewItemDefaults } from './useNewItemDefaults';
/**
 * The error the API client throws for a refusal (`{ code, status, message }` from the server), so
 * code outside `shared/api` can recognise it, and fixtures can build the real shape, without
 * importing the oRPC client itself (`web-orpc-client-only-in-shared-api`).
 */
export { ORPCError as ApiError } from '@orpc/client';
