import type { KeyboardEvent, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { ApiProvider } from '../../../../shared/api';
import { ToastProvider } from '../../../../shared/ui';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { useOutputPlanReorder } from './useOutputPlanReorder';

describe('reorder rollback', () => {
  it('[REQ-channel-030.S4] Escape after a rollback restores the latest server order', () => {
    const original = makeDefaultChannelDetail();
    const reversed = {
      ...original,
      outputPlan: { ...original.outputPlan, types: [...original.outputPlan.types].reverse() },
    };
    const { client } = createMockApiClient();
    const queryClient = new QueryClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(({ channel }) => useOutputPlanReorder(channel), {
      wrapper: Wrapper,
      initialProps: { channel: reversed },
    });
    const output = reversed.outputPlan.types[0]!;
    const key = (value: string) =>
      ({ key: value, preventDefault: vi.fn() }) as unknown as KeyboardEvent<HTMLButtonElement>;
    act(() => hook.result.current.onHandleKeyDown(output, key(' ')));
    hook.rerender({ channel: original });
    act(() => hook.result.current.onHandleKeyDown(output, key('Escape')));
    expect(hook.result.current.types.map((type) => type.id)).toEqual(
      original.outputPlan.types.map((type) => type.id),
    );
  });
  it('[REQ-channel-030.S4] cancelling a pointer drag after rollback restores server order', () => {
    const original = makeDefaultChannelDetail();
    const reversed = {
      ...original,
      outputPlan: { ...original.outputPlan, types: [...original.outputPlan.types].reverse() },
    };
    const { client } = createMockApiClient();
    const queryClient = new QueryClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <MantineProvider env="test">
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={client}>
              <ToastProvider>{children}</ToastProvider>
            </ApiProvider>
          </QueryClientProvider>
        </MantineProvider>
      );
    }
    const hook = renderHook(({ channel }) => useOutputPlanReorder(channel), {
      wrapper: Wrapper,
      initialProps: { channel: reversed },
    });
    const output = reversed.outputPlan.types[0]!;
    act(() => hook.result.current.onDragStart(output.id));
    hook.rerender({ channel: original });
    act(() =>
      hook.result.current.onDragEnd({
        draggableId: output.id,
        type: 'DEFAULT',
        source: { droppableId: output.step, index: 0 },
        destination: null,
        reason: 'CANCEL',
        mode: 'FLUID',
        combine: null,
      }),
    );
    expect(hook.result.current.types.map((type) => type.id)).toEqual(
      original.outputPlan.types.map((type) => type.id),
    );
  });
});
