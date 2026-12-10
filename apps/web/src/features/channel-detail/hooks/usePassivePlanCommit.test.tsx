import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { ApiProvider } from '../../../shared/api';
import { ToastProvider } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { planEdits } from '../model/planDraft';
import { useChannelWrites } from './useChannelWrites';
import { usePassivePlanCommit } from './usePassivePlanCommit';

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
});
