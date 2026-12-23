import { useLayoutEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, screen } from '@testing-library/react';
import { ApiProvider, useApi } from '../../../shared/api';
import { TID, ToastProvider } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { planEdits } from '../model/planDraft';
import { useChannelWrites } from './useChannelWrites';
import { useChannelDetailWrites } from './useChannelDetailWrites';
import { PASSIVE_SUBMIT_DEBOUNCE_MS, usePassivePlanCommit } from './usePassivePlanCommit';

afterEach(() => vi.useRealTimers());

describe('passive plan commits', () => {
  it('[REQ-channel-038.S1] batches edits after the quiet window and drops net-zero changes', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        return usePassivePlanCommit(channel, writes);
      },
      { wrapper: Wrapper },
    );
    act(() => {
      hook.result.current.edit(planEdits.setStepReview('script', 'auto'));
      hook.result.current.edit(planEdits.setSalvage('manual'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsUpdateOutputPlan.mock.calls[0]?.[0]).toMatchObject({
      basePlan: channel.outputPlan,
      salvage: 'manual',
    });
    hook.unmount();

    const fresh = makeDefaultChannelDetail();
    const other = createFakeChannelServer([fresh]);
    function OtherWrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={new QueryClient()}>
            <ApiProvider client={other.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const second = renderHook(() => usePassivePlanCommit(fresh, useChannelWrites(fresh.id)), {
      wrapper: OtherWrapper,
    });
    act(() => {
      second.result.current.edit(planEdits.toggleApprover(fresh.outputPlan.types[0]!.id));
      second.result.current.edit(planEdits.toggleApprover(fresh.outputPlan.types[0]!.id));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(other.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(0);
    second.unmount();
  });
  it('[REQ-channel-038.S2] settles an outgoing batch in its own channel cache after switching', async () => {
    vi.useFakeTimers();
    const first = makeDefaultChannelDetail();
    const second = { ...structuredClone(first), id: 'ch_second', name: 'Second channel' };
    const server = createFakeChannelServer([first, second]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      ({ channel }) => {
        const writes = useChannelWrites(channel.id);
        const { orpc } = useApi();
        return { passive: usePassivePlanCommit(channel, writes), orpc };
      },
      { wrapper: Wrapper, initialProps: { channel: first } },
    );
    const firstKey = hook.result.current.orpc.channels.get.key({
      type: 'query',
      input: { channelId: first.id },
    });
    const secondKey = hook.result.current.orpc.channels.get.key({
      type: 'query',
      input: { channelId: second.id },
    });
    queryClient.setQueryData(firstKey, first);
    queryClient.setQueryData(secondKey, second);
    act(() => hook.result.current.passive.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      hook.rerender({ channel: second });
    });
    expect(queryClient.getQueryData(secondKey)).toEqual(second);
    expect(queryClient.getQueryData(firstKey)).toMatchObject({
      id: first.id,
      outputPlan: { salvage: 'manual' },
    });
    hook.unmount();
  });
  it('[REQ-channel-038.S3] invalidates the outgoing channel after its batch fails', async () => {
    vi.useFakeTimers();
    const first = makeDefaultChannelDetail();
    const second = { ...structuredClone(first), id: 'ch_second', name: 'Second channel' };
    const server = createFakeChannelServer([first, second]);
    server.failNext('updateOutputPlan', 'Unavailable');
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      ({ channel }) => {
        const writes = useChannelWrites(channel.id);
        const { orpc } = useApi();
        return { passive: usePassivePlanCommit(channel, writes), orpc };
      },
      { wrapper: Wrapper, initialProps: { channel: first } },
    );
    const firstKey = hook.result.current.orpc.channels.get.key({
      type: 'query',
      input: { channelId: first.id },
    });
    act(() => hook.result.current.passive.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      hook.rerender({ channel: second });
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: firstKey, exact: true });
    hook.unmount();
  });
  it('[REQ-channel-038.S3] aborts an explicit write when its pending batch conflicts', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    server.failNext('updateOutputPlan', 'Output plan changed elsewhere', 'CONFLICT');
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        const passive = usePassivePlanCommit(channel, writes);
        return {
          passive,
          detail: useChannelDetailWrites(channel, channel.id, [], writes, passive),
          pending: writes.writePending,
        };
      },
      { wrapper: Wrapper },
    );
    act(() => hook.result.current.passive.edit(planEdits.setSalvage('manual')));
    let result: Awaited<ReturnType<typeof hook.result.current.detail.addOutput>> | undefined;
    await act(async () => {
      result = await hook.result.current.detail.addOutput({
        name: 'New',
        kind: 'document',
        step: 'script',
        approver: 'agent',
        brief: '',
      });
    });
    expect(result?.saved).toBe(false);
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId(TID.toastItem)).toHaveLength(1);
    expect(screen.getByTestId(TID.toastItem)).toHaveTextContent(
      'Could not save changes: Output plan changed elsewhere',
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getAllByTestId(TID.toastItem)).toHaveLength(1);
    expect(screen.queryByText('Output plan saved')).not.toBeInTheDocument();
    hook.unmount();
  });

  it('[REQ-channel-038.S2] holds the explicit write guard while its passive batch flushes', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const hold = server.hold('updateOutputPlan');
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        const passive = usePassivePlanCommit(channel, writes);
        return {
          passive,
          detail: useChannelDetailWrites(channel, channel.id, [], writes, passive),
          pending: writes.writePending,
        };
      },
      { wrapper: Wrapper },
    );
    act(() => hook.result.current.passive.edit(planEdits.setSalvage('manual')));
    let first: Promise<unknown>;
    act(() => {
      first = hook.result.current.detail.addOutput({
        name: 'New',
        kind: 'document',
        step: 'script',
        approver: 'agent',
        brief: '',
      });
    });
    await act(async () => {
      await hold.arrived;
    });
    expect(hook.result.current.pending).toBe(true);
    let second: Promise<unknown>;
    act(() => {
      second = hook.result.current.detail.addOutput({
        name: 'Other',
        kind: 'document',
        step: 'script',
        approver: 'agent',
        brief: '',
      });
    });
    await act(async () => {
      hold.release();
      await Promise.all([first!, second!]);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2);
    hook.unmount();
  });
  it('[REQ-channel-038.S2] waits for the next quiet window after edits during a request', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const hold = server.hold('updateOutputPlan');
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(() => usePassivePlanCommit(channel, useChannelWrites(channel.id)), {
      wrapper: Wrapper,
    });
    act(() => hook.result.current.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await hold.arrived;
    act(() => hook.result.current.edit(planEdits.setStepReview('script', 'auto')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    act(() => hook.result.current.edit(planEdits.toggleApprover(channel.outputPlan.types[0]!.id)));
    await act(async () => {
      hold.release();
      await Promise.resolve();
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2);
    const first = server.spies.channelsUpdateOutputPlan.mock.calls[0]![0];
    const second = server.spies.channelsUpdateOutputPlan.mock.calls[1]![0];
    expect(second.basePlan).toEqual({ types: first.types, salvage: first.salvage });
    hook.unmount();
  });
  it('[REQ-channel-038.S2] starts a later edit from the confirmed cache even before new props arrive', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(() => usePassivePlanCommit(channel, useChannelWrites(channel.id)), {
      wrapper: Wrapper,
    });
    act(() => hook.result.current.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    act(() => hook.result.current.edit(planEdits.setStepReview('script', 'auto')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2);
    const first = server.spies.channelsUpdateOutputPlan.mock.calls[0]![0];
    const second = server.spies.channelsUpdateOutputPlan.mock.calls[1]![0];
    expect(second.basePlan).toEqual({ types: first.types, salvage: first.salvage });
    expect(second.salvage).toBe('manual');
    hook.unmount();
  });
  it('[REQ-channel-038.S3] waits for conflict recovery before sending a new edit', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    server.failNext('updateOutputPlan', 'Conflict', 'CONFLICT');
    const hold = server.hold('get');
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        return usePassivePlanCommit(channel, {
          ...writes,
          invalidateChannel: async () => {
            await writes.refreshChannel();
          },
        });
      },
      { wrapper: Wrapper },
    );
    act(() => hook.result.current.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await hold.arrived;
    act(() => hook.result.current.edit(planEdits.setStepReview('script', 'auto')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    await act(async () => {
      hold.release();
      await Promise.resolve();
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2);
    hook.unmount();
  });
  it('[REQ-channel-038.S2] discards a waiting batch before deleting the channel', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        const passive = usePassivePlanCommit(channel, writes);
        return {
          passive,
          detail: useChannelDetailWrites(channel, channel.id, [], writes, passive),
        };
      },
      { wrapper: Wrapper },
    );
    act(() => hook.result.current.passive.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      await hook.result.current.detail.deleteChannel();
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(0);
    expect(server.spies.channelsDelete).toHaveBeenCalledTimes(1);
    hook.unmount();
  });
  it('[REQ-channel-038.S2] does not save or offer undo for an output missing after flush', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        const passive = usePassivePlanCommit(channel, writes);
        return useChannelDetailWrites(channel, channel.id, [], writes, passive);
      },
      { wrapper: Wrapper },
    );
    const missing = { ...channel.outputPlan.types[0]!, id: 'gone' };
    await act(async () => {
      await hook.result.current.removeOutput(missing);
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(0);
    expect(document.body.textContent).not.toContain('Undo');
    hook.unmount();
  });
  it('[REQ-channel-038.S2] keeps the outgoing batch when the new channel is edited before cleanup', async () => {
    vi.useFakeTimers();
    const first = makeDefaultChannelDetail();
    const second = { ...structuredClone(first), id: 'ch_second', name: 'Second channel' };
    const server = createFakeChannelServer([first, second]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      ({ channel }) => {
        const passive = usePassivePlanCommit(channel, useChannelWrites(channel.id));
        useLayoutEffect(() => {
          if (channel.id === second.id) passive.edit(planEdits.setSalvage('manual'));
        }, [channel.id]);
        return passive;
      },
      { wrapper: Wrapper, initialProps: { channel: first } },
    );
    act(() => hook.result.current.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      hook.rerender({ channel: second });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    const ids = server.spies.channelsUpdateOutputPlan.mock.calls.map(([input]) => input.channelId);
    expect(ids).toContain(first.id);
    expect(ids).toContain(second.id);
    hook.unmount();
  });
  it('[REQ-channel-038.S2] flushes pending plan edits before saving field definitions', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const hold = server.hold('updateOutputPlan');
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        const passive = usePassivePlanCommit(channel, writes);
        return {
          passive,
          detail: useChannelDetailWrites(channel, channel.id, [], writes, passive),
        };
      },
      { wrapper: Wrapper },
    );
    act(() => hook.result.current.passive.edit(planEdits.setSalvage('manual')));
    let save: Promise<unknown>;
    act(() => {
      save = hook.result.current.detail.saveDefinitions('series', []);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsSetFieldDefinitions).not.toHaveBeenCalled();
    await act(async () => {
      hold.release();
      await save!;
    });
    expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1);
    hook.unmount();
  });
  it('[REQ-channel-038.S1] treats settings key order as a net-zero edit', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    channel.outputPlan.types[0]!.settings = { first: 1, second: 2 };
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(() => usePassivePlanCommit(channel, useChannelWrites(channel.id)), {
      wrapper: Wrapper,
    });
    act(() =>
      hook.result.current.edit((plan) => ({
        ...plan,
        types: plan.types.map((type, index) =>
          index === 0 ? { ...type, settings: { second: 2, first: 1 } } : type,
        ),
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
    hook.unmount();
  });
  it('[REQ-channel-038.S2] flushes a waiting batch on pagehide', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(() => usePassivePlanCommit(channel, useChannelWrites(channel.id)), {
      wrapper: Wrapper,
    });
    act(() => hook.result.current.edit(planEdits.setSalvage('manual')));
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await Promise.resolve();
    });
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    hook.unmount();
  });
  it('[REQ-channel-038.S3] retries a failed recovery read before the next batch', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    server.failNext('updateOutputPlan', 'Conflict', 'CONFLICT');
    server.failNext('get', 'Read unavailable');
    server.changeElsewhere(channel.id, (current) => {
      current.outputPlan.salvage = 'manual';
    });
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(() => usePassivePlanCommit(channel, useChannelWrites(channel.id)), {
      wrapper: Wrapper,
    });
    act(() => hook.result.current.edit(planEdits.setStepReview('script', 'auto')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    act(() => hook.result.current.edit(planEdits.toggleApprover(channel.outputPlan.types[0]!.id)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(server.spies.channelsGet).toHaveBeenCalledTimes(2);
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2);
    expect(server.spies.channelsUpdateOutputPlan.mock.calls[1]![0].basePlan.salvage).toBe('manual');
    hook.unmount();
  });
});

describe('passive plan edits while another write is pending', () => {
  it('[REQ-channel-018.S3] a step gate edit made in the same tick a write starts sends no plan save', async () => {
    vi.useFakeTimers();
    const channel = makeDefaultChannelDetail();
    const server = createFakeChannelServer([channel]);
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <Notifications />
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={server.client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(
      () => {
        const writes = useChannelWrites(channel.id);
        return { writes, passive: usePassivePlanCommit(channel, writes) };
      },
      { wrapper: Wrapper },
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let write!: Promise<unknown>;
    // The write starts and the gate is clicked before React re-renders the disabled controls.
    act(() => {
      write = hook.result.current.writes.runWrite(() => held, {
        pending: 'Deleting channel…',
        success: 'Channel deleted',
        errorPrefix: 'Could not delete channel',
      });
      hook.result.current.passive.edit(planEdits.toggleStepReview('script'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PASSIVE_SUBMIT_DEBOUNCE_MS * 4);
    });
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
    expect(hook.result.current.passive.draft).toBeNull();

    await act(async () => {
      release();
      await write;
      await vi.advanceTimersByTimeAsync(PASSIVE_SUBMIT_DEBOUNCE_MS * 4);
    });
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
    hook.unmount();
  });
});
