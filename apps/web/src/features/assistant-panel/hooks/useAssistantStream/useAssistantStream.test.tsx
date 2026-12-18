import { describe, it, expect } from 'vitest';

/**
 * REQ-ai-support-008 M2 / REQ-ai-support-002 M1: when a turn ends, the panel renders the server's
 * card for it. A turn's tool writes happen while the stream is live (`running`), so the thread the
 * panel loaded on `sendMessage` holds no card yet — only the terminal event tells the panel the
 * writes are committed and the thread must be re-read.
 *
 * This test drives the real hook against the fake assistant server: the reply streams, the live
 * events include a terminal event, and the hook reports the terminal state so `AssistantPanel` can
 * refresh the thread instead of leaving the turn `running` with an empty card forever.
 */
describe('useAssistantStream terminal signalling (REQ-ai-support-002 M1, M5; REQ-ai-support-008 M2)', () => {
  it('[REQ-ai-support-008.S1] reports a completed turn as terminal so the panel re-reads the thread', async () => {
    const { useAssistantStream } = await import('./useAssistantStream.js');
    const { createFakeAssistantServer } = await import(
      '../../../../test/fake-assistant-server.js'
    );
    const { makeRunningThread, makeEvent } = await import('../../../../test/assistant-fixtures.js');
    const React = await import('react');
    const { renderHook, waitFor } = await import('@testing-library/react');

    const server = createFakeAssistantServer(makeRunningThread('run_1'));
    const wrapper = ({ children }: { children: React.ReactNode }) => children;

    const { result } = renderHook(() => useAssistantStream(server, 'run_1', { reconnectDelayMs: 5 }), {
      wrapper,
    });

    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(1));

    server.pushEvent(makeEvent('run_1', 1, 'running'));
    server.pushEvent(makeEvent('run_1', 2, 'message.delta', { delta: 'Done ' }));
    await waitFor(() => expect(result.current.replyText).toBe('Done '));

    // No terminal event yet: the panel must keep the turn live and keep reconnecting.
    expect(result.current.terminal).toBe(false);

    server.pushEvent(makeEvent('run_1', 3, 'completed'));
    await waitFor(() => expect(result.current.terminal).toBe(true));
    // A terminal event ends the stream: no further subscription is opened.
    const subscriptionCount = server.subscriptions().length;
    expect(subscriptionCount).toBe(1);
    expect(React.version).toBeTruthy();
  });
});
