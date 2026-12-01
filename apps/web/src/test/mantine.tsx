import type { ReactElement, ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { theme } from '../shared/ui/theme';

/**
 * The one provider a component test must mount above a page that renders Mantine components
 * (docs/ui-guide.md §2, §7).
 *
 * The app shell, the Storybook preview and `renderWithProviders` mount `MantineProvider`
 * themselves, so a page never nests another. A test that mounts a page on its own — as the feature
 * tests do — wraps it here instead: `theme` supplies the app's tokens, and `env="test"` keeps
 * portals and transitions deterministic.
 */
export function MantineTestProvider({ children }: { children: ReactNode }) {
  return (
    <MantineProvider theme={theme} defaultColorScheme="auto" env="test">
      {children}
    </MantineProvider>
  );
}

/** Convenience for the tests that only wrap one element. */
export function withMantine(ui: ReactElement): ReactElement {
  return <MantineTestProvider>{ui}</MantineTestProvider>;
}
