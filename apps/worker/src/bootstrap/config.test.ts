import { describe, expect, it } from 'vitest';
import { loadConfig as loadWorkerConfig, type WorkerConfig } from './config.js';
import { seriesPlanWorkerOptions } from '../run/worker.js';

// ROOT-FIX round 3, N-1 (specs/changes/series REQ-series-021 M9, N5): a live job can never be
// failed as stalled, so the lock configuration is validated when the worker starts.

const BASE = { DATABASE_URL: 'postgres://unused', REDIS_URL: 'redis://unused:6379' };

describe('REQ-series-021 worker lock configuration', () => {
  it('[REQ-series-021.S6] the worker lock configuration is validated at startup', () => {
    for (const value of ['5000', '9999']) {
      expect(
        () => loadWorkerConfig({ ...BASE, WORKER_LOCK_DURATION_MS: value }),
        `WORKER_LOCK_DURATION_MS=${value} is refused`,
      ).toThrow(/WORKER_LOCK_DURATION_MS/);
    }

    const accepted: Array<[string | undefined, number]> = [
      ['10000', 10_000],
      ['30000', 30_000],
      [undefined, 300_000],
    ];
    for (const [value, expected] of accepted) {
      const env = value === undefined ? { ...BASE } : { ...BASE, WORKER_LOCK_DURATION_MS: value };
      const config: WorkerConfig = loadWorkerConfig(env);
      expect(config.lockDurationMs).toBe(expected);

      const options = seriesPlanWorkerOptions(config) as ReturnType<
        typeof seriesPlanWorkerOptions
      > & { lockRenewTime?: number; stalledInterval?: number };
      expect(options.maxStalledCount).toBe(0);
      expect(options.lockDuration).toBe(expected);
      expect(options.lockRenewTime, `lockRenewTime for lockDuration ${expected}`).toBeTypeOf(
        'number',
      );
      expect(options.lockRenewTime!).toBeGreaterThan(0);
      expect(2 * options.lockRenewTime!).toBeLessThanOrEqual(options.lockDuration);
      expect(options.stalledInterval, `stalledInterval for lockDuration ${expected}`).toBeTypeOf(
        'number',
      );
    }
  });
});
