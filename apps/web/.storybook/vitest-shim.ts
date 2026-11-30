import { fn, spyOn } from 'storybook/test';

/**
 * Browser-safe stand-in for Vitest's `vi`, used only by the Storybook Vite build.
 *
 * The shared test doubles this UI layer reuses — `src/test/mock-api.ts` and
 * `src/test/fake-channel-server.ts` — build their spies with `vi.fn`, and `.storybook/main.ts`
 * aliases the `vitest` module to this file so those doubles load in a real browser. Importing the
 * real `vitest` outside a Vitest runner throws while Vitest initialises its chai plugins
 * (`Cannot read properties of undefined (reading 'customEqualityTesters')`), which broke the
 * Storybook dev server and the static build.
 *
 * `storybook/test`'s `fn` and `spyOn` are the same instrumented mocks that play functions use.
 */
export const vi = { fn, spyOn };
