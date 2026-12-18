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
  resolve: {
    // Stories exercise `@aio/video`'s current source, never a stale `dist` build (the app build
    // keeps the package exports).
    alias: { '@aio/video': path.join(dirname, '../../packages/video/src/index.ts') },
  },
  test: {
    // The browser server never takes the shared default port: `port: 0` lets the OS pick a free
    // one, so parallel isolation slots (and a running dev Storybook) never collide.
    api: { port: 0 },
    // In CI, Vitest's built-in `github-actions` reporter annotates the PR and writes the job
    // summary, and the `html` reporter (@vitest/ui) writes the report that
    // .github/workflows/ci.yml publishes to R2. Setting `reporters` replaces the defaults, so
    // both defaults are listed here.
    reporters: process.env.CI
      ? ['default', 'github-actions', ['html', { outputDir: 'storybook-test-report' }]]
      : ['default'],
    projects: [
      {
        extends: true,
        plugins: [storybookTest({ configDir: path.join(dirname, '.storybook') })],
        test: {
          name: 'storybook',
          setupFiles: ['./src/test/storybook-radii-setup.ts'],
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
