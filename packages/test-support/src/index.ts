/**
 * `@aio/test-support` — harness support shared by the API e2e, web e2e and visual layers
 * (docs/testing-guide.md §7). It is never imported by application code.
 */

export {
  requireIsolationEnv,
  requirePort,
  requireDatabasePrefix,
  requireVisualSlot,
  E2E_SLOT_ENV,
  VISUAL_SLOT_ENV,
  type VisualSlot,
} from './isolation-env.js';
export { redisDatabase, requireSlotRedisUrl } from './redis.js';
export {
  resetE2eQueues,
  type QueueFactory,
  type QueueHandle,
  type ResetE2eQueuesOptions,
} from './queue-reset.js';
