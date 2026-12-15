import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import { defineMain } from '@storybook/react-vite/node';

/**
 * UI layer (docs/testing-guide.md §6): Storybook for React + Vite.
 *
 * pnpm resolves addons and the framework through symlinks, so both are passed to Storybook as
 * absolute package paths (docs: "storybook-main-pnpm-with-module-resolution").
 */
const getAbsolutePath = (packageName: string) =>
  dirname(fileURLToPath(import.meta.resolve(join(packageName, 'package.json'))));

const here = dirname(fileURLToPath(import.meta.url));

export default defineMain({
  framework: {
    name: getAbsolutePath('@storybook/react-vite'),
    options: {},
  },
  stories: ['../src/**/*.stories.tsx'],
  addons: [getAbsolutePath('@storybook/addon-vitest')],
  core: {
    disableTelemetry: true,
  },
  async viteFinal(config) {
    // Storybook's own build (dev server and static build) must not load the real `vitest` module:
    // the decorated preview reuses the shared test doubles (`src/test/mock-api.ts`,
    // `src/test/fake-channel-server.ts`), which build their spies with Vitest's `vi`, and the
    // real module throws while initialising its chai plugins outside a Vitest runner
    // (`Cannot read properties of undefined (reading 'customEqualityTesters')`).
    //
    // The Storybook Vitest addon applies this same hook while turning stories into tests, and
    // there the real `vitest` module is required (the addon's own setup files import it), so the
    // alias is skipped whenever Vitest is the runner.
    if (process.env.VITEST === 'true') {
      return mergeConfig(config, {
        optimizeDeps: { include: ['storybook/internal/core-events'] },
      });
    }

    return mergeConfig(config, {
      resolve: {
        alias: {
          vitest: join(here, 'vitest-shim.ts'),
        },
      },
    });
  },
});
