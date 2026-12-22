/**
 * Browser-safe stand-in for `vitest/browser`, used only by the Storybook Vite build. A story may
 * size the test runner's viewport; outside the runner the person or BackstopJS sets the viewport,
 * so there is nothing to do.
 */
export const page = { viewport: (_width: number, _height: number) => Promise.resolve() };
