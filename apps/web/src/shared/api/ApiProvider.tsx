import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  apiClient as defaultClient,
  createOrpcUtils,
  orpc as defaultOrpc,
  type ApiClient,
  type OrpcQueryUtils,
} from './client';

export interface ApiContextValue {
  client: ApiClient;
  orpc: OrpcQueryUtils;
}

const ApiContext = createContext<ApiContextValue>({
  client: defaultClient,
  orpc: defaultOrpc,
});

export interface ApiProviderProps {
  client?: ApiClient;
  children: ReactNode;
}

export function ApiProvider({ client, children }: ApiProviderProps) {
  const value = useMemo<ApiContextValue>(() => {
    if (!client) {
      return { client: defaultClient, orpc: defaultOrpc };
    }
    return {
      client,
      orpc: createOrpcUtils(client),
    };
  }, [client]);

  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>;
}

export function useApi(): ApiContextValue {
  return useContext(ApiContext);
}
