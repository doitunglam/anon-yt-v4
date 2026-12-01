import { useContext, type ReactNode } from 'react';
import { MantineContext, MantineProvider } from '@mantine/core';
import { theme } from './theme';

/**
 * Guarantees a Mantine theme for a subtree that renders Mantine components (docs/ui-guide.md §2).
 *
 * The app shell, Storybook's preview and `renderWithProviders` already mount `MantineProvider`
 * with the shared `theme`, so there this component renders its children untouched and never nests
 * a second provider or a second colour-scheme manager. A component test that mounts a page or the
 * toast provider on its own gets the same theme from here instead of crashing with
 * "@mantine/core: MantineProvider was not found in component tree".
 */
export function MantineScope({ children }: { children: ReactNode }) {
  const insideMantine = useContext(MantineContext) !== null;
  if (insideMantine) {
    return <>{children}</>;
  }
  return (
    <MantineProvider theme={theme} defaultColorScheme="auto" env="test">
      {children}
    </MantineProvider>
  );
}
