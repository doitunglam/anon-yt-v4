import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { DropResult } from '@hello-pangea/dnd';
import type { OutputKindId, OutputType, StepId } from '@aio/contract';
import { ApiProvider, type ApiClient } from '../../../../shared/api';
import { ToastProvider } from '../../../../shared/ui';
import { theme } from '../../../../shared/ui';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { isAnyStepKind, useOutputPlanReorder } from './useOutputPlanReorder';

/**
 * Unit tests for `useOutputPlanReorder` pure reordering rules, step/kind boundaries,
 * keyboard movement, drop rules, announcements, and CAS rollback
 * (`specs/changes/channel/test-list.md` TL-016, REQ-channel-030).
 *
 * Reorder is drag and keyboard only (D11): there is no `Move up` / `Move down`, so every move here
 * is either a keyboard lift/arrow/drop on the grip or a `DropResult`.
 */

function makeWrapper(client: ApiClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MantineProvider theme={theme} env="test">
        <Notifications />
        <QueryClientProvider client={queryClient}>
          <ApiProvider client={client}>
            <ToastProvider>{children}</ToastProvider>
          </ApiProvider>
        </QueryClientProvider>
      </MantineProvider>
    );
  };
}

function out(id: string, name: string, kind: OutputKindId, step: StepId): OutputType {
  return {
    id,
    name,
    kind,
    step,
    brief: '',
    checklist: [],
    partChecklist: [],
    approver: 'agent',
    settings: {},
  };
}

function keyEvent(key: string): ReactKeyboardEvent<HTMLButtonElement> {
  return {
    key,
    preventDefault: vi.fn(),
  } as unknown as ReactKeyboardEvent<HTMLButtonElement>;
}

function dropResult(
  draggableId: string,
  sourceStep: StepId,
  sourceIndex: number,
  destStep: StepId | null,
  destIndex = 0,
): DropResult {
  return {
    draggableId,
    type: 'DEFAULT',
    source: { droppableId: sourceStep, index: sourceIndex },
    destination: destStep ? { droppableId: destStep, index: destIndex } : null,
    reason: 'DROP',
    mode: 'FLUID',
    combine: null,
  };
}

type HookHandle = {
  onHandleKeyDown: (o: OutputType, e: ReactKeyboardEvent<HTMLButtonElement>) => void;
};

/**
 * Sends one key to the grip in its own `act`: each press must render before the next, because the
 * drop compares against the order the arrows produced (`typesRef` is refreshed on render).
 */
function pressKey(hook: HookHandle, output: OutputType, key: string): void {
  act(() => {
    hook.onHandleKeyDown(output, keyEvent(key));
  });
}

/** Lifts, moves `times` places with the arrow key, then drops: one complete keyboard reorder. */
function keyboardReorder(
  hook: HookHandle,
  output: OutputType,
  key: 'ArrowUp' | 'ArrowDown',
  times = 1,
): void {
  pressKey(hook, output, ' ');
  for (let i = 0; i < times; i += 1) pressKey(hook, output, key);
  pressKey(hook, output, ' ');
}

describe('isAnyStepKind', () => {
  it.each([
    { kind: 'series-plan' as OutputKindId, expected: false },
    { kind: 'fact-sheet' as OutputKindId, expected: false },
    { kind: 'clippings' as OutputKindId, expected: false },
    { kind: 'script' as OutputKindId, expected: false },
    { kind: 'voice-over' as OutputKindId, expected: false },
    { kind: 'shot-list' as OutputKindId, expected: false },
    { kind: 'moves' as OutputKindId, expected: false },
    { kind: 'cut-renders' as OutputKindId, expected: false },
    { kind: 'video' as OutputKindId, expected: false },
    { kind: 'package' as OutputKindId, expected: false },
    { kind: 'thumbnail' as OutputKindId, expected: false },
    { kind: 'shorts' as OutputKindId, expected: false },
    { kind: 'document' as OutputKindId, expected: true },
    { kind: 'fields' as OutputKindId, expected: true },
  ])('[REQ-channel-030.S3] isAnyStepKind("$kind") === $expected', ({ kind, expected }) => {
    expect(isAnyStepKind(kind)).toBe(expected);
  });
});

describe('useOutputPlanReorder keyboard rules inside a fixed step', () => {
  it('[REQ-channel-030.S2] fixed-step outputs swap with their immediate neighbour inside their own step and stop at the boundaries', async () => {
    // Include every fixed kind in its own step so every OUTPUT_KIND_STEP mapping is exercised,
    // plus an 'any' kind wedged between two fixed kinds in script.
    const types: OutputType[] = [
      out('t1', 'Series A', 'series-plan', 'topic'),
      out('t2', 'Series B', 'series-plan', 'topic'),
      out('i1', 'Facts', 'fact-sheet', 'investigation'),
      out('i2', 'Clippings', 'clippings', 'investigation'),
      out('s1', 'Script', 'script', 'script'),
      out('s_doc', 'Mid Doc', 'document', 'script'),
      out('s2', 'Voice Over', 'voice-over', 'script'),
      out('s3', 'Shot List', 'shot-list', 'script'),
      out('m1', 'Moves', 'moves', 'material'),
      out('m2', 'Cut Renders', 'cut-renders', 'material'),
      out('a1', 'Video', 'video', 'assembly'),
      out('a2', 'Package', 'package', 'assembly'),
      out('a3', 'Thumb', 'thumbnail', 'assembly'),
      out('a4', 'Shorts', 'shorts', 'assembly'),
    ];
    const channel = makeDefaultChannelDetail({ outputPlan: { salvage: 'ai', types } });
    const savedPlans: OutputType[][] = [];
    const { client } = createMockApiClient({
      channelsUpdateOutputPlan: async (input) => {
        const nextTypes = input.types.map((t, idx) => ({ ...t, id: t.id ?? `gen_${idx}` }));
        savedPlans.push(nextTypes);
        return {
          ...channel,
          outputPlan: { salvage: input.salvage ?? channel.outputPlan.salvage, types: nextTypes },
        };
      },
    });

    const { result } = renderHook(() => useOutputPlanReorder(channel), {
      wrapper: makeWrapper(client),
    });

    // Top of a step: ArrowUp announces the boundary and changes nothing.
    act(() => {
      result.current.onHandleKeyDown(types[0]!, keyEvent(' '));
    });
    act(() => {
      result.current.onHandleKeyDown(types[0]!, keyEvent('ArrowUp'));
    });
    expect(result.current.announcement).toBe('Series A cannot move up further.');
    act(() => {
      result.current.onHandleKeyDown(types[0]!, keyEvent(' '));
    });
    expect(savedPlans).toHaveLength(0);

    // Script swaps with its immediate neighbour Mid Doc (an 'any' kind) and stays in step script.
    keyboardReorder(result.current, types[4]!, 'ArrowDown');
    await waitFor(() => expect(savedPlans).toHaveLength(1));
    expect(savedPlans[0]!.filter((t) => t.step === 'script').map((t) => t.id)).toEqual([
      's_doc',
      's1',
      's2',
      's3',
    ]);
    expect(savedPlans[0]!.find((t) => t.id === 's1')?.step).toBe('script');
  });

  it('[REQ-channel-030.S3] any-step output swaps inside its step and crosses every step boundary in STEP_ORDER', async () => {
    const types: OutputType[] = [
      out('t1', 'Series plan', 'series-plan', 'topic'),
      out('f1', 'Free Fields', 'fields', 'topic'),
      out('i1', 'Facts', 'fact-sheet', 'investigation'),
      out('s1', 'Script', 'script', 'script'),
      out('m1', 'Moves', 'moves', 'material'),
      out('a1', 'Video', 'video', 'assembly'),
    ];
    let currentChannel = makeDefaultChannelDetail({
      outputPlan: { salvage: 'ai', types },
    });
    const { client } = createMockApiClient({
      channelsUpdateOutputPlan: async (input) => {
        const nextTypes = input.types.map((t, idx) => ({ ...t, id: t.id ?? `gen_${idx}` }));
        currentChannel = {
          ...currentChannel,
          outputPlan: {
            salvage: input.salvage ?? currentChannel.outputPlan.salvage,
            types: nextTypes,
          },
        };
        return currentChannel;
      },
    });

    const { result, rerender } = renderHook(({ ch }) => useOutputPlanReorder(ch), {
      initialProps: { ch: currentChannel },
      wrapper: makeWrapper(client),
    });

    const keyboardStepDown = async () => {
      const f1 = result.current.types.find((t) => t.id === 'f1')!;
      keyboardReorder(result.current, f1, 'ArrowDown');
      await waitFor(() => expect(result.current.pending).toBe(false));
      rerender({ ch: currentChannel });
    };

    // topic index 1 -> index 0: swap inside topic, still in topic.
    keyboardReorder(result.current, types[1]!, 'ArrowUp');
    await waitFor(() => expect(result.current.pending).toBe(false));
    rerender({ ch: currentChannel });
    expect(result.current.types.slice(0, 2).map((t) => `${t.step}:${t.id}`)).toEqual([
      'topic:f1',
      'topic:t1',
    ]);

    // Up from the top of topic: no step above, so the move is refused.
    const f1AtTop = result.current.types[0]!;
    act(() => {
      result.current.onHandleKeyDown(f1AtTop, keyEvent(' '));
      result.current.onHandleKeyDown(f1AtTop, keyEvent('ArrowUp'));
    });
    expect(result.current.announcement).toBe('Free Fields cannot move up further.');
    act(() => {
      result.current.onHandleKeyDown(f1AtTop, keyEvent('Escape'));
    });

    // Down through every step: topic -> investigation -> script -> material -> assembly.
    await keyboardStepDown(); // topic index 0 -> index 1 (after t1)
    expect(result.current.types.filter((t) => t.step === 'topic').map((t) => t.id)).toEqual([
      't1',
      'f1',
    ]);

    await keyboardStepDown(); // topic -> start of investigation (unshift before i1)
    expect(result.current.types.filter((t) => t.step === 'investigation').map((t) => t.id)).toEqual(
      ['f1', 'i1'],
    );
    expect(result.current.types.find((t) => t.id === 'f1')).toMatchObject({
      id: 'f1',
      name: 'Free Fields',
      kind: 'fields',
      step: 'investigation',
    });

    await keyboardStepDown(); // investigation index 0 -> index 1
    await keyboardStepDown(); // investigation -> start of script
    expect(result.current.types.filter((t) => t.step === 'script').map((t) => t.id)).toEqual([
      'f1',
      's1',
    ]);

    await keyboardStepDown(); // script index 0 -> index 1
    await keyboardStepDown(); // script -> start of material
    expect(result.current.types.filter((t) => t.step === 'material').map((t) => t.id)).toEqual([
      'f1',
      'm1',
    ]);

    await keyboardStepDown(); // material index 0 -> index 1
    await keyboardStepDown(); // material -> start of assembly
    expect(result.current.types.filter((t) => t.step === 'assembly').map((t) => t.id)).toEqual([
      'f1',
      'a1',
    ]);

    await keyboardStepDown(); // assembly index 0 -> index 1 (last overall)
    const f1AtEnd = result.current.types.find((t) => t.id === 'f1')!;
    act(() => {
      result.current.onHandleKeyDown(f1AtEnd, keyEvent(' '));
      result.current.onHandleKeyDown(f1AtEnd, keyEvent('ArrowDown'));
    });
    expect(result.current.announcement).toBe('Free Fields cannot move down further.');
    act(() => {
      result.current.onHandleKeyDown(f1AtEnd, keyEvent('Escape'));
    });

    // Moving up from the end of assembly swaps inside it, then from the start pushes onto the END
    // of material.
    keyboardReorder(result.current, f1AtEnd, 'ArrowUp');
    await waitFor(() => expect(result.current.pending).toBe(false));
    rerender({ ch: currentChannel });
    expect(result.current.types.filter((t) => t.step === 'assembly').map((t) => t.id)).toEqual([
      'f1',
      'a1',
    ]);
    const f1AtStartOfAssembly = result.current.types.find((t) => t.id === 'f1')!;
    keyboardReorder(result.current, f1AtStartOfAssembly, 'ArrowUp');
    await waitFor(() => expect(result.current.pending).toBe(false));
    rerender({ ch: currentChannel });
    expect(result.current.types.filter((t) => t.step === 'material').map((t) => t.id)).toEqual([
      'm1',
      'f1',
    ]);
  });

  it('[REQ-channel-030.S3] a fixed-step kind never crosses a step boundary from the keyboard', async () => {
    const types: OutputType[] = [
      out('i1', 'Facts', 'fact-sheet', 'investigation'),
      out('i2', 'Clippings', 'clippings', 'investigation'),
      out('s1', 'Script', 'script', 'script'),
    ];
    const channel = makeDefaultChannelDetail({ outputPlan: { salvage: 'ai', types } });
    const updateSpy = vi.fn();
    const { client } = createMockApiClient({ channelsUpdateOutputPlan: updateSpy });
    const { result } = renderHook(() => useOutputPlanReorder(channel), {
      wrapper: makeWrapper(client),
    });

    // At the end of investigation, ArrowDown is refused instead of moving into script.
    act(() => {
      result.current.onHandleKeyDown(types[1]!, keyEvent(' '));
      result.current.onHandleKeyDown(types[1]!, keyEvent('ArrowDown'));
    });
    expect(result.current.announcement).toBe('Clippings cannot move down further.');
    act(() => {
      result.current.onHandleKeyDown(types[1]!, keyEvent(' '));
    });
    expect(updateSpy).not.toHaveBeenCalled();
    expect(result.current.types.find((t) => t.id === 'i2')?.step).toBe('investigation');
  });
});

describe('useOutputPlanReorder keyboard, drop, samePlanOrder, and rollback rules', () => {
  it('[REQ-channel-030.S2] keyboard reorder swaps fixed output with immediate neighbour, announces exact position, and skips API save when dropped unchanged', async () => {
    const types: OutputType[] = [
      out('t1', 'Series plan', 'series-plan', 'topic'),
      out('s1', 'Script', 'script', 'script'),
      out('s_doc', 'Brief Doc', 'document', 'script'),
      out('s2', 'Voice Over', 'voice-over', 'script'),
    ];
    const channel = makeDefaultChannelDetail({
      outputPlan: { salvage: 'ai', types },
    });
    const updateSpy = vi.fn(async (input) => ({
      ...channel,
      outputPlan: { salvage: input.salvage, types: input.types },
    }));
    const { client } = createMockApiClient({ channelsUpdateOutputPlan: updateSpy });

    const { result } = renderHook(() => useOutputPlanReorder(channel), {
      wrapper: makeWrapper(client),
    });

    const script = types[1]!;

    // Lift Script with Space
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent(' '));
    });
    expect(result.current.keyboardDraggingId).toBe('s1');
    expect(result.current.announcement).toBe(
      'Picked up Script. Use arrow keys to move, Space or Enter to drop, Escape to cancel.',
    );

    // ArrowUp at index 0 hits boundary
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent('ArrowUp'));
    });
    expect(result.current.announcement).toBe('Script cannot move up further.');

    // ArrowDown swaps fixed-step Script with immediate neighbour Brief Doc (index 0 -> index 1)
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent('ArrowDown'));
    });
    expect(result.current.types.filter((t) => t.step === 'script').map((t) => t.id)).toEqual([
      's_doc',
      's1',
      's2',
    ]);
    expect(result.current.announcement).toBe('Moved Script to position 2 of 3 in Script.');

    // ArrowDown again to index 2, then another ArrowDown hits bottom boundary
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent('ArrowDown'));
    });
    expect(result.current.announcement).toBe('Moved Script to position 3 of 3 in Script.');
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent('ArrowDown'));
    });
    expect(result.current.announcement).toBe('Script cannot move down further.');

    // Move back up twice to original position and drop -> samePlanOrder returns true -> NO API call!
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent('ArrowUp'));
    });
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent('ArrowUp'));
    });
    act(() => {
      result.current.onHandleKeyDown(script, keyEvent(' '));
    });
    expect(result.current.keyboardDraggingId).toBeNull();
    expect(result.current.announcement).toBe('Dropped Script.');
    expect(updateSpy).not.toHaveBeenCalled();

    // Lifting a ghost output not in types hits index < 0 guard in moveInKeyboard
    const ghost = out('ghost', 'Ghost', 'script', 'script');
    act(() => {
      result.current.onHandleKeyDown(ghost, keyEvent(' '));
    });
    act(() => {
      result.current.onHandleKeyDown(ghost, keyEvent('ArrowDown'));
    });
    expect(result.current.announcement).toBe('Ghost cannot move down further.');
    act(() => {
      result.current.onHandleKeyDown(ghost, keyEvent('Escape'));
    });

    // Now move a single any-step output across step boundary into an empty step:
    // flat id sequence is identical (['only_doc']), ONLY `step` changed -> samePlanOrder MUST be false and save!
    const singleDoc = out('only_doc', 'Solo Doc', 'document', 'topic');
    const singleChannel = makeDefaultChannelDetail({
      outputPlan: { salvage: 'ai', types: [singleDoc] },
    });
    const stepSaveSpy = vi.fn(async (input) => ({
      ...singleChannel,
      outputPlan: { salvage: input.salvage, types: input.types },
    }));
    const singleMock = createMockApiClient({ channelsUpdateOutputPlan: stepSaveSpy });
    const singleHook = renderHook(() => useOutputPlanReorder(singleChannel), {
      wrapper: makeWrapper(singleMock.client),
    });

    act(() => {
      singleHook.result.current.onHandleKeyDown(singleDoc, keyEvent('Enter'));
    });
    act(() => {
      singleHook.result.current.onHandleKeyDown(singleDoc, keyEvent('ArrowDown'));
    });
    expect(singleHook.result.current.types[0]!.step).toBe('investigation');
    expect(singleHook.result.current.announcement).toBe(
      'Moved Solo Doc to position 1 of 1 in Investigation.',
    );
    act(() => {
      singleHook.result.current.onHandleKeyDown(singleDoc, keyEvent('Enter'));
    });
    await waitFor(() => expect(stepSaveSpy).toHaveBeenCalledTimes(1));
  });

  it('[REQ-channel-030.S2] keyboard Escape cancels reorder and restores original order without API call', () => {
    const types: OutputType[] = [
      out('s1', 'Script', 'script', 'script'),
      out('s2', 'Voice Over', 'voice-over', 'script'),
    ];
    const channel = makeDefaultChannelDetail({ outputPlan: { salvage: 'ai', types } });
    const updateSpy = vi.fn();
    const { client } = createMockApiClient({ channelsUpdateOutputPlan: updateSpy });
    const { result } = renderHook(() => useOutputPlanReorder(channel), {
      wrapper: makeWrapper(client),
    });

    act(() => {
      result.current.onHandleKeyDown(types[0]!, keyEvent(' '));
    });
    act(() => {
      result.current.onHandleKeyDown(types[0]!, keyEvent('ArrowDown'));
    });
    expect(result.current.types.map((t) => t.id)).toEqual(['s2', 's1']);

    act(() => {
      result.current.onHandleKeyDown(types[0]!, keyEvent('Escape'));
    });
    expect(result.current.types.map((t) => t.id)).toEqual(['s1', 's2']);
    expect(result.current.keyboardDraggingId).toBeNull();
    expect(result.current.announcement).toBe('Cancelled reordering Script.');
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('[REQ-channel-030.S2] [REQ-channel-030.S3] onDragEnd enforces fixed-step rule, allows any-step cross-step drop at exact targetIndex, and ignores no-ops', async () => {
    const types: OutputType[] = [
      out('s1', 'Script', 'script', 'script'),
      out('s2', 'Voice Over', 'voice-over', 'script'),
      out('d1', 'Cross Doc', 'document', 'script'),
      out('a1', 'Video', 'video', 'assembly'),
      out('a2', 'Shorts', 'shorts', 'assembly'),
    ];
    let currentChannel = makeDefaultChannelDetail({ outputPlan: { salvage: 'ai', types } });
    const savedCalls: OutputType[][] = [];
    const { client } = createMockApiClient({
      channelsUpdateOutputPlan: async (input) => {
        const nextTypes = input.types.map((t, idx) => ({ ...t, id: t.id ?? `gen_${idx}` }));
        savedCalls.push(nextTypes);
        currentChannel = {
          ...currentChannel,
          outputPlan: {
            salvage: input.salvage ?? currentChannel.outputPlan.salvage,
            types: nextTypes,
          },
        };
        return currentChannel;
      },
    });

    const { result, rerender } = renderHook(({ ch }) => useOutputPlanReorder(ch), {
      initialProps: { ch: currentChannel },
      wrapper: makeWrapper(client),
    });

    // 1. No destination -> no-op
    act(() => {
      result.current.onDragEnd(dropResult('s1', 'script', 0, null));
    });
    expect(savedCalls).toHaveLength(0);

    // 2. Fixed-step dropped into another step -> refused
    act(() => {
      result.current.onDragEnd(dropResult('s1', 'script', 0, 'assembly', 0));
    });
    expect(savedCalls).toHaveLength(0);
    expect(result.current.types.filter((t) => t.step === 'script').map((t) => t.id)).toEqual([
      's1',
      's2',
      'd1',
    ]);

    // 3. Fixed-step dropped within same step -> reorders cleanly
    act(() => {
      result.current.onDragEnd(dropResult('s1', 'script', 0, 'script', 1));
    });
    await waitFor(() => expect(savedCalls).toHaveLength(1));
    rerender({ ch: currentChannel });
    expect(result.current.types.filter((t) => t.step === 'script').map((t) => t.id)).toEqual([
      's2',
      's1',
      'd1',
    ]);

    // 4. Any-step dropped into another step at targetIndex = 1 (between Video and Shorts)
    act(() => {
      result.current.onDragEnd(dropResult('d1', 'script', 2, 'assembly', 1));
    });
    await waitFor(() => expect(savedCalls).toHaveLength(2));
    rerender({ ch: currentChannel });
    expect(result.current.types.filter((t) => t.step === 'script').map((t) => t.id)).toEqual([
      's2',
      's1',
    ]);
    expect(
      result.current.types.filter((t) => t.step === 'assembly').map((t) => `${t.id}:${t.step}`),
    ).toEqual(['a1:assembly', 'd1:assembly', 'a2:assembly']);
    expect(result.current.types.find((t) => t.id === 'd1')).toMatchObject({
      id: 'd1',
      name: 'Cross Doc',
      kind: 'document',
      step: 'assembly',
    });

    // 5. Dropping from wrong sourceStep (item not in source step) -> no-op
    act(() => {
      result.current.onDragEnd(dropResult('d1', 'topic', 0, 'assembly', 0));
    });
    expect(savedCalls).toHaveLength(2);
  });

  it('[REQ-channel-030.S4] rolls back optimistic keyboard reorder when updateOutputPlan rejects', async () => {
    const types: OutputType[] = [
      out('a1', 'Video', 'video', 'assembly'),
      out('a2', 'Shorts', 'shorts', 'assembly'),
    ];
    const channel = makeDefaultChannelDetail({ outputPlan: { salvage: 'ai', types } });
    const { client } = createMockApiClient({
      channelsUpdateOutputPlan: async () => {
        throw new Error('Output plan changed elsewhere');
      },
    });

    const { result } = renderHook(() => useOutputPlanReorder(channel), {
      wrapper: makeWrapper(client),
    });

    keyboardReorder(result.current, types[0]!, 'ArrowDown');

    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.types.map((t) => t.id)).toEqual(['a1', 'a2']);
  });
});
