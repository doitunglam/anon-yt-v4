import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The API e2e layer (`test/**/*.e2e-spec.ts`) boots a real app and runs through
    // `vitest.e2e.config.ts`; it must not run in the unit suite.
    exclude: [...configDefaults.exclude, 'test/**'],
  },
});
