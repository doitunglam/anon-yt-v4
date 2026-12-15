import { DEFAULT_THEME } from '@mantine/core';
import { theme } from '../shared/ui/theme/theme';

/** Matches EditorModal's full-screen breakpoint using the same theme tokens. */
export function isMobileViewport(): boolean {
  const breakpoint = theme.breakpoints?.sm ?? DEFAULT_THEME.breakpoints.sm;
  return window.matchMedia(`(max-width: calc(${breakpoint} - 0.01em))`).matches;
}
