import { describe, expect, it } from 'vitest';
import { DEFAULT_QUEUE_PREFIX, queuePrefixFromEnv } from '@aio/agent-events';
import { loadConfig as loadWorkerConfig } from './bootstrap/config.js';

/**
 * The BullMQ queue namespace of this process (`QUEUE_PREFIX`).
 *
 * Several isolation slots run `pnpm verify` at the same time on one machine against one Redis
 * server, and a suite that starts the real worker must not be able to see — or consume — another
 * stack's `agent-jobs`. The prefix is that boundary, and `bull` (BullMQ's own default) keeps every
 * production key byte-identical when nothing sets it (docs/testing-guide.md §7).
 */

const BASE_ENV = {
  DATABASE_URL: 'postgresql://app:app@127.0.0.1:15432/app',
  REDIS_URL: 'redis://127.0.0.1:16379/11',
};

describe('queue namespace configuration (QUEUE_PREFIX)', () => {
  it('[REQ-ai-support-002.S1] an unset QUEUE_PREFIX keeps BullMQ’s own bull prefix', () => {
    expect(DEFAULT_QUEUE_PREFIX).toBe('bull');
    expect(queuePrefixFromEnv(undefined)).toBe('bull');
    // An empty or whitespace-only value is not a namespace; it must never become an empty prefix.
    expect(queuePrefixFromEnv('')).toBe('bull');
    expect(queuePrefixFromEnv('   ')).toBe('bull');
    // The worker config the Worker/Queue/QueueEvents factories read agrees.
    expect(loadWorkerConfig(BASE_ENV).queuePrefix).toBe('bull');
  });

  it('[REQ-ai-support-002.S1] QUEUE_PREFIX names this process’s queue namespace', () => {
    const prefix = 'test-7f3c1a2e-run';
    expect(queuePrefixFromEnv(prefix)).toBe(prefix);
    expect(loadWorkerConfig({ ...BASE_ENV, QUEUE_PREFIX: prefix }).queuePrefix).toBe(prefix);
  });
});
