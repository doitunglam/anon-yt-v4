import { useState, type ReactNode } from 'react';
import { localStorageColorSchemeManager, MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { definePreview, type Decorator } from '@storybook/react-vite';
import { addons } from 'storybook/preview-api';
import { PLAY_FUNCTION_THREW_EXCEPTION, STORY_FINISHED } from 'storybook/internal/core-events';
import { ApiProvider, type ApiClient } from '../src/shared/api';
import { ToastProvider } from '../src/shared/ui/feedback/ToastProvider';
import { cssVariablesResolver, theme } from '../src/shared/ui/theme/theme';
import { createFakeChannelServer } from '../src/test/fake-channel-server';
import { markStoryFinished } from '../src/visual/story-readiness';
// The same two Mantine stylesheets the app shell loads (docs/ui-guide.md §5 rule 3); a story's
// own layout is Mantine props or the feature's `*.module.css`.
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
// The same self-hosted Studio desk typefaces as `src/main.tsx` (`docs/ui-guide.md` §12.1), so a
// story renders -- and the visual layer captures -- the type the app paints.
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/instrument-sans/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';

/**
 * UI layer decorators (docs/testing-guide.md §6). Every story runs inside the same providers as
 * the app shell (`src/main.tsx`), with Mantine outermost (see the `decorators` entry at the end of
 * this file for the ordering rule):
 *
 * - Mantine's `MantineProvider`, carrying the shared `theme`, the notifications region and the
 *   scheme the story renders in;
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
  /**
   * How the story's Mantine provider gets its scheme. `forced` (default) pins it to the toolbar's
   * `colorScheme` global, which is what the visual layer captures. `toggle` leaves Mantine's own
   * localStorage manager in charge, so a story about the header switch can actually flip it —
   * a forced provider ignores `setColorScheme` by design.
   */
  colorSchemeControl?: 'forced' | 'toggle';
}

/** The toolbar global this preview reads (`globalTypes.colorScheme`). */
export interface AppGlobals {
  colorScheme?: 'light' | 'dark';
}

/**
 * The scheme one story renders in. Anything but an explicit `dark` global falls back to `light`,
 * so a story never depends on the machine's OS preference.
 */
function schemeOf(globals: unknown): 'light' | 'dark' {
  return (globals as AppGlobals | undefined)?.colorScheme === 'dark' ? 'dark' : 'light';
}

function resolveApiClient(parameters: AppParameters): ApiClient {
  if (typeof parameters.apiClient === 'function') return parameters.apiClient();
  if (parameters.apiClient) return parameters.apiClient;
  return createFakeChannelServer().client;
}

function createStoryRouter() {
  const content: { story: ReactNode } = { story: null };
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <>{content.story}</> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  return { router, content };
}

const storyRouters = new Map<string, ReturnType<typeof createStoryRouter>>();

function StoryRouter({ story, id }: { story: ReactNode; id: string }) {
  const entry = storyRouters.get(id);
  if (!entry) throw new Error(`Story router was not prepared for ${id}`);
  entry.content.story = story;
  return <RouterProvider router={entry.router} />;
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

function StoryMantine({
  children,
  colorScheme,
  control,
}: {
  children: ReactNode;
  colorScheme: 'light' | 'dark';
  control: 'forced' | 'toggle';
}) {
  // `toggle` keeps Mantine's own manager in charge so a story about the header switch can flip the
  // scheme for real; `forced` pins the toolbar's scheme, which is what the visual layer captures.
  // Either way that manager is a *fresh* one per mount: the app's default writes the real key in
  // the browser's localStorage, which would leak one story's scheme into the next.
  const [colorSchemeManager] = useState(() => localStorageColorSchemeManager());

  return control === 'toggle' ? (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme={colorScheme}
      colorSchemeManager={colorSchemeManager}
    >
      <Notifications />
      {children}
    </MantineProvider>
  ) : (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="auto"
      forceColorScheme={colorScheme}
    >
      <Notifications />
      {children}
    </MantineProvider>
  );
}

/**
 * The preview's own Mantine provider, forced to the toolbar's scheme unless a story asks to drive
 * the scheme itself (docs/ui-guide.md §2 "Colour scheme (light & dark)", §7). Without the force,
 * every story would follow the machine's OS and a screenshot run could never ask for one scheme on
 * purpose. It wraps the story, not the toast region: `withFakeApi`'s `ToastProvider` is outside it.
 */
const withMantine: Decorator = (Story, context) => {
  const parameters = context.parameters as AppParameters;
  return (
    <StoryMantine
      colorScheme={schemeOf(context.globals)}
      control={parameters.colorSchemeControl ?? 'forced'}
    >
      <Story />
    </StoryMantine>
  );
};

const withRouter: Decorator = (Story, { id }) => <StoryRouter id={id} story={<Story />} />;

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
  globalTypes: {
    // The UI layer's scheme switch (docs/ui-guide.md §7): every story renders in the chosen scheme,
    // and the visual layer asks for dark with `&globals=colorScheme:dark` instead of guessing at
    // the machine's OS. Light stays the default so existing baselines keep their pixels.
    colorScheme: {
      description: 'Mantine colour scheme the story renders in',
      toolbar: {
        title: 'Scheme',
        icon: 'contrast',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { colorScheme: 'light' },
  // Storybook applies this list with the *first* entry innermost, so the last entry is the outermost
  // wrapper: `withMantine` sits above `withFakeApi`'s `ToastProvider`, and the toast region renders
  // inside that provider instead of mounting one of its own. That provider is also what forces the
  // story's scheme, so a dark story really paints dark.
  decorators: [withRouter, withQueryClient, withFakeApi, withMantine],
  // The finished event includes assertion reports; afterEach also runs after some failed plays.
  async beforeEach({ canvasElement, id }) {
    canvasElement.removeAttribute('data-story-ready');
    const storyRouter = createStoryRouter();
    storyRouters.set(id, storyRouter);
    await storyRouter.router.load();
    const channel = addons.getChannel();
    let playFailed = false;
    const onPlayError = () => {
      playFailed = true;
    };
    const onFinished = (result: { storyId: string; status: string }) => {
      if (result.storyId === id) {
        markStoryFinished(
          canvasElement,
          playFailed || result.status !== 'success' ? 'error' : 'success',
        );
      }
    };
    channel.on(PLAY_FUNCTION_THREW_EXCEPTION, onPlayError);
    channel.on(STORY_FINISHED, onFinished);
    return () => {
      channel.off(PLAY_FUNCTION_THREW_EXCEPTION, onPlayError);
      channel.off(STORY_FINISHED, onFinished);
      storyRouters.delete(id);
    };
  },
});
