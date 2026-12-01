import { e2eSlot } from './stack.js';
import { resumeStaleAssistantQueue } from './assistant.js';
import { resumeStalePlanQueue } from './queue.js';

/**
 * Playwright global setup: before a suite starts, undo the pieces of state a journey holds outside
 * Postgres. The plan queue lives in the slot's Redis, so a run that died between `holdPlanQueue()`
 * and its `finally` would leave every later journey's plan job waiting forever; the assistant queue
 * has the same hold for the same reason (`holdAssistantQueue()`). Resuming a queue that is not
 * paused is a no-op.
 */
export default async function globalSetup(): Promise<void> {
  await resumeStalePlanQueue();
  await resumeStaleAssistantQueue();
  console.log(`[web-e2e] isolation slot ${e2eSlot().databasePrefix} ready`);
}
