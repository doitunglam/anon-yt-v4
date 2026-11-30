import { test as base, expect } from '@playwright/test';
import { ChannelsApi } from './api.js';
import { e2eSlot } from './stack.js';

export interface E2eFixtures {
  /** Seeds and asserts channel data over the real API of the isolation slot. */
  channelsApi: ChannelsApi;
}

/**
 * Fixtures for the web e2e layer (`apps/web/e2e/<journey>.spec.ts`): the real API, worker, and web
 * are already running on the isolation-slot ports (`playwright.config.ts`); tests seed their own
 * data over HTTP and drive the browser like the owner would.
 */
export const test = base.extend<E2eFixtures>({
  channelsApi: async ({ request }, use) => {
    await use(new ChannelsApi(request, e2eSlot().apiUrl));
  },
});

export { expect };
