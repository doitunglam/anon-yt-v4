/**
 * The web e2e layer's queue reset: one implementation, in `@aio/test-support` (docs/testing-guide.md
 * §7). This module only names the variable this layer's refusal talks about — the web layer learns
 * its slot from `E2E_REDIS_URL`.
 */

import { resetE2eQueues as resetSlotQueues } from '@aio/test-support';

export { requireSlotRedisUrl } from '@aio/test-support';

/** Empties the slot's queues, refusing db 0 before it builds a client. */
export function resetE2eQueues(redisUrl: string | undefined): Promise<void> {
  return resetSlotQueues(redisUrl, { source: 'E2E_REDIS_URL' });
}
