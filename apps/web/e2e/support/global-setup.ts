import { e2eSlot } from './stack.js';
import { resumeStalePlanQueue } from './queue.js';

/**
 * Playwright global setup: before a suite starts, undo the one piece of state a journey holds
 * outside Postgres. The plan queue lives in the slot's Redis, so a run that died between
 * `holdPlanQueue()` and its `finally` would leave every later journey's plan job waiting forever.
 * Resuming a queue that is not paused is a no-op.
 */
export default async function globalSetup(): Promise<void> {
  await resumeStalePlanQueue();
  console.log(`[web-e2e] isolation slot ${e2eSlot().databasePrefix} ready`);
}
