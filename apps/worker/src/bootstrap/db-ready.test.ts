import { describe, expect, it, vi } from 'vitest';
import { waitForPostgres } from './db-ready.js';

/** An error shaped like the ones pg throws, so the guard sees the real SQLSTATE. */
function pgError(code: string, message = `pg error ${code}`): Error {
  return Object.assign(new Error(message), { code });
}

describe('waitForPostgres', () => {
  it('resolves on the first successful probe without sleeping', async () => {
    const probe = vi.fn(async () => {});
    const sleep = vi.fn(async () => {});

    await waitForPostgres(probe, { timeoutMs: 10_000, sleep });

    expect(probe).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries while the database does not exist yet, then succeeds', async () => {
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(pgError('3D000', 'database "zz_test" does not exist'))
      .mockRejectedValueOnce(pgError('42P01', 'relation "runs" does not exist'))
      .mockResolvedValueOnce(undefined);
    const sleep = vi.fn(async () => {});

    await waitForPostgres(probe, { timeoutMs: 10_000, sleep });

    expect(probe).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it('retries a refused socket while the server is still starting', async () => {
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(pgError('ECONNREFUSED'))
      .mockResolvedValueOnce(undefined);
    const sleep = vi.fn(async () => {});

    await waitForPostgres(probe, { timeoutMs: 10_000, sleep });

    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('retries an error it does not recognise, so an unknown code is slow, never fatal', async () => {
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(pgError('XX000', 'internal error while starting up'))
      .mockResolvedValueOnce(undefined);
    const sleep = vi.fn(async () => {});

    await waitForPostgres(probe, { timeoutMs: 10_000, sleep });

    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('reports each retry so a waiting boot is visible in the log', async () => {
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(pgError('3D000', 'database "zz_test" does not exist'))
      .mockResolvedValueOnce(undefined);
    const onRetry = vi.fn();

    await waitForPostgres(probe, {
      timeoutMs: 10_000,
      sleep: async () => {},
      onRetry,
    });

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ code: '3D000' }), 1);
  });

  it('rethrows bad credentials at once instead of waiting for them', async () => {
    const authError = pgError('28P01', 'password authentication failed');
    const probe = vi.fn(async () => {
      throw authError;
    });
    const sleep = vi.fn(async () => {});

    await expect(waitForPostgres(probe, { timeoutMs: 10_000, sleep })).rejects.toThrow(
      'password authentication failed',
    );

    expect(probe).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up with the last error once the timeout is spent', async () => {
    let now = 0;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const probe = vi.fn(async () => {
      throw pgError('3D000', 'database "zz_test" does not exist');
    });
    const sleep = vi.fn(async (ms: number) => {
      now += ms;
    });

    await expect(waitForPostgres(probe, { timeoutMs: 1_000, sleep })).rejects.toThrow(
      'database "zz_test" does not exist',
    );

    expect(probe.mock.calls.length).toBeGreaterThan(1);
    dateSpy.mockRestore();
  });

  it('does not retry at all when the timeout is zero', async () => {
    const probe = vi.fn(async () => {
      throw pgError('3D000');
    });
    const sleep = vi.fn(async () => {});

    await expect(waitForPostgres(probe, { timeoutMs: 0, sleep })).rejects.toThrow();

    expect(probe).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
