import { describe, expect, it } from 'vitest';
import { resetE2eQueues, type QueueHandle } from './queue-reset.js';
import { requireSlotRedisUrl, redisDatabase } from './redis.js';

/**
 * The slot guard around the queue reset (docs/testing-guide.md §7): a run either clears the queues of
 * its own isolation slot, or it clears nothing at all.
 *
 * A fake client stands in for BullMQ, so these tests observe exactly which queues were cleared and
 * with which connection, without touching Redis.
 */
interface ClearedQueue {
  name: string;
  url: string;
  force: boolean;
  count: number;
  closed: boolean;
}

function recordingFactory(cleared: ClearedQueue[]) {
  return (name: string, connection: { url: string }): QueueHandle => {
    const entry: ClearedQueue = {
      name,
      url: connection.url,
      force: false,
      count: 0,
      closed: false,
    };
    cleared.push(entry);
    return {
      async obliterate(options) {
        entry.force = options.force;
        entry.count = options.count;
      },
      async close() {
        entry.closed = true;
      },
    };
  };
}

describe('resetE2eQueues', () => {
  it('refuses Redis db 0 before it builds a client, so no queue of the developer stack is touched', async () => {
    const cleared: ClearedQueue[] = [];

    await expect(
      resetE2eQueues('redis://127.0.0.1:16379', {
        source: 'E2E_REDIS_URL',
        createQueue: recordingFactory(cleared),
      }),
    ).rejects.toThrow(/E2E_REDIS_URL points at Redis db 0/);

    expect(cleared).toEqual([]);
  });

  it('refuses an unset connection before it builds a client, naming the variable and the slot rule', async () => {
    const cleared: ClearedQueue[] = [];

    await expect(
      resetE2eQueues(undefined, {
        source: 'E2E_REDIS_URL',
        createQueue: recordingFactory(cleared),
      }),
    ).rejects.toThrow(/E2E_REDIS_URL is required for e2e runs/);

    expect(cleared).toEqual([]);
  });

  it('clears every app queue on the slot connection once, and closes each client', async () => {
    const cleared: ClearedQueue[] = [];
    const slotUrl = 'redis://127.0.0.1:16379/9';

    await resetE2eQueues(slotUrl, {
      source: 'E2E_REDIS_URL',
      createQueue: recordingFactory(cleared),
    });

    expect(cleared.map((entry) => entry.name)).toEqual(['agent-jobs']);
    for (const entry of cleared) {
      expect(entry.url).toBe(slotUrl);
      expect(entry.force).toBe(true);
      expect(entry.count).toBeGreaterThan(0);
      expect(entry.closed).toBe(true);
    }
  });

  it('closes the client it opened even when clearing the queue fails', async () => {
    let closed = false;

    await expect(
      resetE2eQueues('redis://127.0.0.1:16379/9', {
        createQueue: () => ({
          async obliterate() {
            throw new Error('queue is in use');
          },
          async close() {
            closed = true;
          },
        }),
      }),
    ).rejects.toThrow('queue is in use');

    expect(closed).toBe(true);
  });
});

describe('requireSlotRedisUrl', () => {
  it('reads the database the way ioredis does, so a pathless URL is db 0', () => {
    expect(redisDatabase('redis://127.0.0.1:16379')).toBe(0);
    expect(redisDatabase('redis://127.0.0.1:16379/')).toBe(0);
    expect(redisDatabase('redis://127.0.0.1:16379/0')).toBe(0);
    expect(redisDatabase('redis://127.0.0.1:16379/12')).toBe(12);
  });

  it('refuses db 0 and a malformed database number, and accepts a slot database', () => {
    expect(() => requireSlotRedisUrl('redis://127.0.0.1:16379/0', 'REDIS_URL')).toThrow(/db 0/);
    expect(() => requireSlotRedisUrl('redis://127.0.0.1:16379/x', 'REDIS_URL')).toThrow(
      /Invalid Redis database/,
    );
    expect(requireSlotRedisUrl('redis://127.0.0.1:16379/9', 'REDIS_URL')).toBe(
      'redis://127.0.0.1:16379/9',
    );
  });

  it('keeps the refusal message generic, so it never suggests another worker slot database', () => {
    for (const url of ['redis://127.0.0.1:16379', 'redis://127.0.0.1:16379/0']) {
      expect(() => requireSlotRedisUrl(url, 'REDIS_URL')).toThrow(/never db 0/);
      expect(() => requireSlotRedisUrl(url, 'REDIS_URL')).not.toThrow(/16379\/\d/);
    }
  });
});
