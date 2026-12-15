import { trace } from '@opentelemetry/api';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './client';

describe('API transport', () => {
  afterEach(() => {
    trace.disable();
    vi.unstubAllGlobals();
  });

  it('[SKEL] propagates a browser span on an outgoing HTTP call', async () => {
    const provider = new TracerProvider();
    trace.setGlobalTracerProvider(provider);
    const fetchCall = vi.fn().mockResolvedValue(
      new Response('[]', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchCall);
    await createApiClient('http://example.test').jobs.list();
    const request = fetchCall.mock.calls[0]?.[0] as Request;
    expect(request.headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    await provider.shutdown();
  });

  it('[SKEL] sends cancel over WebSocket with per-call trace context', async () => {
    const provider = new TracerProvider();
    trace.setGlobalTracerProvider(provider);
    const frames: Array<{ i: string; p: { u: string; h: Record<string, string> } }> = [];
    const urls: string[] = [];
    class Socket extends EventTarget {
      static CLOSING = 2;
      readyState = 1;
      constructor(url: URL) {
        super();
        urls.push(url.toString());
      }
      send(frame: string) {
        const request = JSON.parse(frame) as (typeof frames)[number];
        frames.push(request);
        queueMicrotask(() =>
          this.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({ i: request.i, p: { b: { json: { ok: true } } } }),
            }),
          ),
        );
      }
    }
    const fetchCall = vi.fn();
    vi.stubGlobal('fetch', fetchCall);
    vi.stubGlobal('WebSocket', Socket);
    const result = await createApiClient('https://example.test').jobs.cancel({ runId: 'run-1' });
    expect(result).toEqual({ ok: true });
    expect(urls).toEqual(['wss://example.test/ws']);
    expect(fetchCall).not.toHaveBeenCalled();
    expect(frames[0]?.p.u).toBe('/jobs/cancel');
    expect(frames[0]?.p.h.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    await provider.shutdown();
  });
});
