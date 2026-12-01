import { useState, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { definePreview, type Decorator } from '@storybook/react-vite';
import { ApiProvider, type ApiClient } from '../src/shared/api';
import { ToastProvider } from '../src/shared/ui/ToastProvider';
import { theme } from '../src/shared/ui/theme';
import { createFakeChannelServer } from '../src/test/fake-channel-server';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
// Legacy global stylesheet: the stories still render with it until the pages migrate to Mantine
// (docs/ui-guide.md §5), so it loads after the Mantine CSS so Mantine's reset lands first.
import '../src/shared/styles/global.css';

/**
 * UI layer decorators (docs/testing-guide.md §6). Every story runs inside the same providers as
 * the app shell (`src/main.tsx`):
 *
 * - a TanStack Router with an in-memory history (`createMemoryHistory`), so `useNavigate` and
 *   `<Link>` resolve without a browser URL;
 * - a per-story React Query client with retries and window-focus refetching off, so loading and
 *   error stories settle immediately instead of retrying;
 * - the stateful fake channels API (`src/test/fake-channel-server.ts`, built on
 *   `src/test/mock-api.ts` and shared with the web scenario tests), which keeps the server's
 *   transitions instead of mocking them away. A story overrides it with
 *   `parameters.apiClient` — either a client or a factory that builds one per mount (needed when
 *   the story holds or fails the next call).
 */

/** Shape of this preview's story parameters. */
export interface AppParameters {
  /** The API client for one story, or a factory that builds one per mount. */
  apiClient?: ApiClient | (() => ApiClient);
}

function resolveApiClient(parameters: AppParameters): ApiClient {
  if (typeof parameters.apiClient === 'function') return parameters.apiClient();
  if (parameters.apiClient) return parameters.apiClient;
  return createFakeChannelServer().client;
}

function StoryRouter({ story }: { story: ReactNode }) {
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute({ component: () => <>{story}</> }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    }),
  );
  return <RouterProvider router={router} />;
}

function StoryQueryClient({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      }),
  );
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function StoryApi({ children, client }: { children: ReactNode; client: ApiClient }) {
  return (
    <ApiProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </ApiProvider>
  );
}

function StoryMantine({ children }: { children: ReactNode }) {
  return (
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <Notifications />
      {children}
    </MantineProvider>
  );
}

const withMantine: Decorator = (Story) => (
  <StoryMantine>
    <Story />
  </StoryMantine>
);

const withRouter: Decorator = (Story) => <StoryRouter story={<Story />} />;

const withQueryClient: Decorator = (Story) => (
  <StoryQueryClient>
    <Story />
  </StoryQueryClient>
);

const withFakeApi: Decorator = (Story, context) => {
  const [client] = useState<ApiClient>(() => resolveApiClient(context.parameters as AppParameters));
  return (
    <StoryApi client={client}>
      <Story />
    </StoryApi>
  );
};

export default definePreview({
  addons: [],
  parameters: {
    layout: 'fullscreen',
  },
  decorators: [withMantine, withRouter, withQueryClient, withFakeApi],
});
