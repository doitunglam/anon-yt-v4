import { contract } from '@aio/contract';
import { AGENT_JOBS_QUEUE } from '@aio/agent-events';

export const apiPlaceholder = {
  service: '@aio/api',
  queue: AGENT_JOBS_QUEUE,
  procedures: Object.keys(contract),
};
