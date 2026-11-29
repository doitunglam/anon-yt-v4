import { AGENT_JOBS_QUEUE, runEventsChannel } from '@aio/agent-events';

export const workerPlaceholder = {
  service: '@aio/worker',
  queue: AGENT_JOBS_QUEUE,
  sampleChannel: runEventsChannel('placeholder'),
};
