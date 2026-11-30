import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';

/**
 * UI layer runner (docs/testing-guide.md §6): the Storybook Vitest addon turns every
 * `*.stories.tsx` story and its `play` function into a headless browser test. Kept in its own
 * config so `pnpm test` (jsdom unit tests, `vitest.config.ts`) and `pnpm test:storybook` never
 * load each other's projects.
 *
 * The stories are discovered from `.storybook/main.ts`; this file only supplies the browser
 * environment and the project name `storybook`.
 */
const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    // The browser server never takes the shared default port: `port: 0` lets the OS pick a free
    // one, so parallel isolation slots (and a running dev Storybook) never collide.
    api: { port: 0 },
    projects: [
      {
        extends: true,
        plugins: [storybookTest({ configDir: path.join(dirname, '.storybook') })],
        test: {
          name: 'storybook',
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({}),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
