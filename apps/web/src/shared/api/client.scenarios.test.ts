import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './client';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('HTTP transport during page hiding', () => {
  it('[REQ-channel-038.S2] uses keepalive only while the document is hidden', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    const fetchCall = vi.fn().mockImplementation(
      async () =>
        new Response('[]', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchCall);
    const client = createApiClient('http://example.test');
    visibility.mockReturnValue('hidden');
    await client.jobs.list();
    expect(fetchCall.mock.calls[0]?.[1]).toMatchObject({ keepalive: true });
    visibility.mockReturnValue('visible');
    await client.jobs.list();
    expect(fetchCall.mock.calls[1]?.[1]?.keepalive).not.toBe(true);
  });
});
