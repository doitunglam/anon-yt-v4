import type { Browser, BrowserContext, Page } from '@playwright/test';
import { e2eSlot } from './stack.js';

/**
 * Pairwise context matrix helper (`specs/changes/channel/test-list.md` §5).
 *
 * Covers 100% of all 2-way pairs across:
 *   - viewport (4): 320×640, 375×667, 768×1024, 1440×900
 *   - colorScheme (2): light, dark
 *   - input (3): mouse, keyboard, touch (`hasTouch: true`, plus `isMobile: true` below `sm`)
 *   - profile (2): nominal, stress
 */

export type InputMode = 'mouse' | 'keyboard' | 'touch';
export type ColorScheme = 'light' | 'dark';
export type ContextProfile = 'nominal' | 'stress';

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ContextSpec {
  id: string;
  viewport: ViewportSize;
  colorScheme: ColorScheme;
  input: InputMode;
  profile: ContextProfile;
}

export const VIEWPORTS = {
  mobile320: { width: 320, height: 640 },
  mobile375: { width: 375, height: 667 },
  tablet768: { width: 768, height: 1024 },
  /** Just above `sm`: the 240px desktop navbar sits beside the page (round 3 review, finding 1). */
  tablet800: { width: 800, height: 1024 },
  desktop1440: { width: 1440, height: 900 },
} as const satisfies Record<string, ViewportSize>;

/** Orthogonal 12-row 2-way covering array matching `specs/changes/channel/test-list.md` §5. */
export const PAIRWISE_CONTEXTS: readonly ContextSpec[] = [
  {
    id: 'CTX-01',
    viewport: VIEWPORTS.mobile320,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'stress',
  },
  {
    id: 'CTX-02',
    viewport: VIEWPORTS.mobile320,
    colorScheme: 'dark',
    input: 'keyboard',
    profile: 'nominal',
  },
  {
    id: 'CTX-03',
    viewport: VIEWPORTS.mobile320,
    colorScheme: 'dark',
    input: 'touch',
    profile: 'stress',
  },
  {
    id: 'CTX-04',
    viewport: VIEWPORTS.mobile375,
    colorScheme: 'dark',
    input: 'mouse',
    profile: 'nominal',
  },
  {
    id: 'CTX-05',
    viewport: VIEWPORTS.mobile375,
    colorScheme: 'light',
    input: 'keyboard',
    profile: 'stress',
  },
  {
    id: 'CTX-06',
    viewport: VIEWPORTS.mobile375,
    colorScheme: 'light',
    input: 'touch',
    profile: 'nominal',
  },
  {
    id: 'CTX-07',
    viewport: VIEWPORTS.tablet768,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'nominal',
  },
  {
    id: 'CTX-08',
    viewport: VIEWPORTS.tablet768,
    colorScheme: 'dark',
    input: 'keyboard',
    profile: 'stress',
  },
  {
    id: 'CTX-09',
    viewport: VIEWPORTS.tablet768,
    colorScheme: 'light',
    input: 'touch',
    profile: 'stress',
  },
  {
    id: 'CTX-10',
    viewport: VIEWPORTS.desktop1440,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'stress',
  },
  {
    id: 'CTX-11',
    viewport: VIEWPORTS.desktop1440,
    colorScheme: 'dark',
    input: 'keyboard',
    profile: 'nominal',
  },
  {
    id: 'CTX-12',
    viewport: VIEWPORTS.desktop1440,
    colorScheme: 'dark',
    input: 'touch',
    profile: 'stress',
  },
] as const;

/**
 * Navbar-edge contexts (`REQ-channel-026.S8`, `REQ-channel-033.S4`, `REQ-channel-036.S2`): `768` and
 * `800` with the desktop navbar visible, in light and dark. Not part of the pairwise array above —
 * they pin the width band where fixed side columns squeezed output names and the profile header.
 */
export const NAVBAR_EDGE_CONTEXTS: readonly ContextSpec[] = [
  {
    id: 'CTX-13',
    viewport: VIEWPORTS.tablet768,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'nominal',
  },
  {
    id: 'CTX-14',
    viewport: VIEWPORTS.tablet768,
    colorScheme: 'dark',
    input: 'mouse',
    profile: 'stress',
  },
  {
    id: 'CTX-15',
    viewport: VIEWPORTS.tablet800,
    colorScheme: 'light',
    input: 'mouse',
    profile: 'stress',
  },
  {
    id: 'CTX-16',
    viewport: VIEWPORTS.tablet800,
    colorScheme: 'dark',
    input: 'mouse',
    profile: 'nominal',
  },
] as const;

/** Mantine `sm` breakpoint is `48em` = `768px`. */
export function isBelowSm(viewport: ViewportSize): boolean {
  return viewport.width < 768;
}

export function formatContext(spec: ContextSpec): string {
  return `${spec.id} (${spec.viewport.width}x${spec.viewport.height}, ${spec.colorScheme}, ${spec.input}, ${spec.profile})`;
}

export interface OpenedContext {
  context: BrowserContext;
  page: Page;
  /** Console `error` messages and uncaught page errors recorded during the session. */
  errors: string[];
  close: () => Promise<void>;
}

/**
 * Creates a fresh Playwright `BrowserContext` configured for `spec` — including real touch
 * emulation (`hasTouch: true` and `isMobile: true` below `sm`) when `spec.input === 'touch'` —
 * and returns the page plus an error collector and cleanup function.
 */
export async function openContextPage(
  browser: Browser,
  spec: ContextSpec,
  baseURL: string = e2eSlot().webUrl,
): Promise<OpenedContext> {
  const isTouch = spec.input === 'touch';
  const context = await browser.newContext({
    baseURL,
    viewport: spec.viewport,
    colorScheme: spec.colorScheme,
    hasTouch: isTouch,
    isMobile: isTouch && isBelowSm(spec.viewport),
  });
  const page = await context.newPage();
  const errors: string[] = [];

  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });

  return {
    context,
    page,
    errors,
    close: async () => {
      await context.close();
    },
  };
}
