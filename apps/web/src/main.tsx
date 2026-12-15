import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { ApiProvider } from './shared/api';
import { initTelemetry } from './shared/telemetry';
import { ToastProvider } from './shared/ui/feedback/ToastProvider';
import { cssVariablesResolver, theme } from './shared/ui/theme/theme';
import { routeTree } from './routeTree.gen';
// Mantine's stylesheets are the only global CSS (docs/ui-guide.md §5 rule 3); component styles
// are Mantine props or `*.module.css` files scoped to their feature.
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
// Studio desk typefaces, self-hosted (`docs/ui-guide.md` §12.1), so first paint never waits on a
// CDN. Bricolage Grotesque is the variable display face for headings; Instrument Sans and
// JetBrains Mono are the UI and key faces the theme names in `shared/ui/theme.ts`.
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/instrument-sans/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';

initTelemetry(import.meta.env.VITE_OTEL_EXPORTER_OTLP_ENDPOINT);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="auto"
    >
      <Notifications />
      <QueryClientProvider client={queryClient}>
        <ApiProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </ApiProvider>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
);
