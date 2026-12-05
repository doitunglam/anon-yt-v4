import type { ReactElement, ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderOptions, type RenderResult } from '@testing-library/react';
import { ApiProvider, type ApiClient } from '../shared/api';
import { ToastProvider } from '../shared/ui/feedback/ToastProvider';
import { theme } from '../shared/ui/theme/theme';

/**
 * The app's provider stack for unit tests (docs/ui-guide.md §7).
 *
 * Every render goes through the same layers `src/main.tsx` sets up, so a component test never
 * wires providers by hand and never renders without Mantine's theme and notifications context:
 *
 * - `MantineProvider` with the shared `theme` and `env="test"`, which disables transitions with
 *   delay, portals and detached-element hiding so assertions stay deterministic in jsdom;
 * - `Notifications`, the portal region `@mantine/notifications` renders into;
 * - a per-render React Query client with retries and window-focus refetching off, so loading and
 *   error states settle immediately instead of retrying;
 * - `ApiProvider` with the test's fake client (the shared test doubles in `src/test/`);
 * - `ToastProvider`, the in-page toast region `useActionToast` writes to (`REQ-channel-015`).
 */
export interface RenderWithProvidersOptions extends Omit<RenderOptions, 'wrapper'> {
  /** The API client under test; defaults to `ApiProvider`'s own default client. */
  client?: ApiClient;
  /** A pre-built query client, for tests that pre-seed or inspect the cache. */
  queryClient?: QueryClient;
}

function Providers({
  children,
  client,
  queryClient,
}: {
  children: ReactNode;
  client?: ApiClient;
  queryClient?: QueryClient;
}) {
  const resolvedQueryClient =
    queryClient ??
    new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

  return (
    <MantineProvider theme={theme} env="test" defaultColorScheme="auto">
      <Notifications />
      <QueryClientProvider client={resolvedQueryClient}>
        <ApiProvider client={client}>
          <ToastProvider>{children}</ToastProvider>
        </ApiProvider>
      </QueryClientProvider>
    </MantineProvider>
  );
}

/** RTL `render` wrapped in the full app provider stack. */
export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderResult {
  const { client, queryClient, ...renderOptions } = options;

  return render(ui, {
    wrapper: ({ children }) => (
      <Providers client={client} queryClient={queryClient}>
        {children}
      </Providers>
    ),
    ...renderOptions,
  });
}
