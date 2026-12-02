import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { DropResult } from '@hello-pangea/dnd';
import type { ChannelDetail, OutputKindId, OutputType, StepId } from '@aio/contract';
import { useApi } from '../../shared/api';
import { useActionToast } from '../../shared/ui/useActionToast';

/** The five pipeline steps in display order (`REQ-channel-030` M1). */
const STEP_ORDER: readonly StepId[] = ['topic', 'investigation', 'script', 'material', 'assembly'];

/**
 * The step each output kind is fixed to, mirrored from the API's output-kind metadata.
 *
 * A fixed kind may only move inside its own step; an `'any'` kind (`document`, `fields`) may move
 * between steps (`REQ-channel-030` M3). The kind's step is not part of the channel payload, so the
 * client keeps this small mirror instead of guessing from the output's current step.
 */
const OUTPUT_KIND_STEP: Record<OutputKindId, StepId | 'any'> = {
  'series-plan': 'topic',
  'fact-sheet': 'investigation',
  clippings: 'investigation',
  script: 'script',
  'voice-over': 'script',
  'shot-list': 'script',
  moves: 'material',
  'cut-renders': 'material',
  video: 'assembly',
  package: 'assembly',
  thumbnail: 'assembly',
  shorts: 'assembly',
  document: 'any',
  fields: 'any',
};

/** True when the kind may move between steps (`'any'`-step kinds such as `document`). */
export function isAnyStepKind(kind: OutputKindId): boolean {
  return OUTPUT_KIND_STEP[kind] === 'any';
}

interface StepGroup {
  step: StepId;
  items: OutputType[];
}

function groupByStep(types: readonly OutputType[]): StepGroup[] {
  return STEP_ORDER.map((step) => ({
    step,
    items: types.filter((type) => type.step === step),
  }));
}

function flatten(groups: readonly StepGroup[]): OutputType[] {
  return groups.flatMap((group) => group.items);
}

function swap(items: OutputType[], first: number, second: number): void {
  const a = items[first];
  const b = items[second];
  if (!a || !b) return;
  items[first] = b;
  items[second] = a;
}

/**
 * The plan after `Move up`/`Move down` in a row `Menu` (`REQ-channel-030` M2, M3).
 *
 * - A fixed-step output moves to the next fixed output of its own step, skipping `'any'` outputs
 *   (which do not belong to the step's fixed order); at the end of that order the move is disabled.
 * - An `'any'`-step output swaps with its neighbour inside the step and, at a step boundary, moves
 *   into the adjacent step.
 */
function moveInMenu(
  types: readonly OutputType[],
  output: OutputType,
  direction: -1 | 1,
): OutputType[] | null {
  const groups = groupByStep(types);
  const group = groups.find((candidate) => candidate.step === output.step);
  if (!group) return null;
  const index = group.items.findIndex((candidate) => candidate.id === output.id);
  if (index < 0) return null;

  if (isAnyStepKind(output.kind)) {
    const neighbour = index + direction;
    if (neighbour >= 0 && neighbour < group.items.length) {
      swap(group.items, index, neighbour);
      return flatten(groups);
    }
    const stepIndex = STEP_ORDER.indexOf(output.step);
    const targetStep = STEP_ORDER[stepIndex + direction];
    if (!targetStep) return null;
    const target = groups.find((candidate) => candidate.step === targetStep);
    if (!target) return null;
    group.items.splice(index, 1);
    const moved = { ...output, step: targetStep };
    if (direction === 1) target.items.unshift(moved);
    else target.items.push(moved);
    return flatten(groups);
  }

  let cursor = index + direction;
  while (cursor >= 0 && cursor < group.items.length) {
    const candidate = group.items[cursor];
    if (
      candidate &&
      !isAnyStepKind(candidate.kind) &&
      OUTPUT_KIND_STEP[candidate.kind] === output.step
    ) {
      swap(group.items, index, cursor);
      return flatten(groups);
    }
    cursor += direction;
  }
  return null;
}

/** The plan after one keyboard arrow: the output swaps with its neighbour inside its step. */
function moveWithinStep(
  types: readonly OutputType[],
  output: OutputType,
  direction: -1 | 1,
): OutputType[] | null {
  const groups = groupByStep(types);
  const group = groups.find((candidate) => candidate.step === output.step);
  if (!group) return null;
  const index = group.items.findIndex((candidate) => candidate.id === output.id);
  const neighbour = index + direction;
  if (index < 0 || neighbour < 0 || neighbour >= group.items.length) return null;
  swap(group.items, index, neighbour);
  return flatten(groups);
}

/** The plan after a drop, or `null` when the drop breaks the fixed-step rule. */
function moveInDrop(
  types: readonly OutputType[],
  moved: OutputType,
  sourceStep: StepId,
  targetStep: StepId,
  targetIndex: number,
): OutputType[] | null {
  if (sourceStep !== targetStep && !isAnyStepKind(moved.kind)) return null;
  const groups = groupByStep(types);
  const source = groups.find((candidate) => candidate.step === sourceStep);
  const target = groups.find((candidate) => candidate.step === targetStep);
  if (!source || !target) return null;
  const index = source.items.findIndex((candidate) => candidate.id === moved.id);
  if (index < 0) return null;
  source.items.splice(index, 1);
  target.items.splice(targetIndex, 0, { ...moved, step: targetStep });
  return flatten(groups);
}

function sameOrder(first: readonly OutputType[], second: readonly OutputType[]): boolean {
  return (
    first.length === second.length &&
    first.every((output, index) => output.id === second[index]?.id)
  );
}

export interface OutputPlanReorder {
  /** The plan the card renders: the server order plus the owner's optimistic reorder. */
  types: OutputType[];
  /** True while a reorder write is in flight (`REQ-channel-018` M1). */
  pending: boolean;
  /** The output currently lifted by pointer or keyboard DnD, if any. */
  draggingId: string | null;
  /** The output currently lifted by the keyboard path (used for the row's lifted state). */
  keyboardDraggingId: string | null;
  canMoveUp: (output: OutputType) => boolean;
  canMoveDown: (output: OutputType) => boolean;
  moveUp: (output: OutputType) => void;
  moveDown: (output: OutputType) => void;
  onDragStart: (draggableId: string) => void;
  onDragEnd: (result: DropResult) => void;
  onHandleKeyDown: (output: OutputType, event: KeyboardEvent<HTMLButtonElement>) => void;
}

/**
 * Reorder writes for the `Outputs & Review Map` Timeline (`REQ-channel-030`).
 *
 * A drop, a `Move up`/`Move down` or a keyboard move is applied to the plan the card shows, then
 * saved through `channels.updateOutputPlan` with the plan the page last read as `basePlan`
 * (`REQ-channel-022` CAS) and the shared `useActionToast` pending/success/error toasts
 * (`REQ-channel-015`). A rejected write — including `CONFLICT` — restores the server-confirmed
 * order and re-reads the channel, so a stale order is never shown as saved (`REQ-channel-030` M5).
 */
export function useOutputPlanReorder(channel: ChannelDetail): OutputPlanReorder {
  const { client } = useApi();
  const { runWithToast } = useActionToast();
  const queryClient = useQueryClient();

  const [types, setTypes] = useState<OutputType[]>(channel.outputPlan.types);
  const [pending, setPending] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [keyboardDraggingId, setKeyboardDraggingId] = useState<string | null>(null);

  const channelRef = useRef(channel);
  channelRef.current = channel;
  const typesRef = useRef(types);
  typesRef.current = types;
  const pendingRef = useRef(false);
  pendingRef.current = pending;
  const keyboardRef = useRef<{ id: string; original: OutputType[] } | null>(null);
  const lastPlanRef = useRef(channel.outputPlan);

  useEffect(() => {
    if (lastPlanRef.current === channel.outputPlan) return;
    lastPlanRef.current = channel.outputPlan;
    // A keyboard move in progress is the owner's current order; a background read must not undo it.
    if (keyboardRef.current) return;
    setTypes(channel.outputPlan.types);
  }, [channel.outputPlan]);

  const save = useCallback(
    async (next: OutputType[]) => {
      if (pendingRef.current) return;
      const base = channelRef.current;
      pendingRef.current = true;
      setPending(true);
      try {
        const updated = await runWithToast(
          () =>
            client.channels.updateOutputPlan({
              channelId: base.id,
              types: next,
              salvage: base.outputPlan.salvage,
              basePlan: base.outputPlan,
            }),
          {
            pending: 'Saving output plan…',
            success: 'Output plan saved',
            errorPrefix: 'Save failed',
          },
        );
        await queryClient.cancelQueries({ queryKey: ['channels', base.id], exact: true });
        queryClient.setQueryData(['channels', base.id], updated);
        void queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
      } catch {
        setTypes(base.outputPlan.types);
        void queryClient.invalidateQueries({ queryKey: ['channels', base.id], exact: true });
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [client, queryClient, runWithToast],
  );

  const apply = useCallback(
    (next: OutputType[]) => {
      if (pendingRef.current) return;
      setTypes(next);
      void save(next);
    },
    [save],
  );

  const move = useCallback(
    (output: OutputType, direction: -1 | 1) => {
      const next = moveInMenu(typesRef.current, output, direction);
      if (next) apply(next);
    },
    [apply],
  );

  const onDragStart = useCallback((draggableId: string) => {
    setDraggingId(draggableId);
  }, []);

  const onDragEnd = useCallback(
    (result: DropResult) => {
      setDraggingId(null);
      if (pendingRef.current) return;
      const { source, destination, draggableId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) {
        return;
      }
      const moved = typesRef.current.find((candidate) => candidate.id === draggableId);
      if (!moved) return;
      const next = moveInDrop(
        typesRef.current,
        moved,
        source.droppableId as StepId,
        destination.droppableId as StepId,
        destination.index,
      );
      if (next) apply(next);
    },
    [apply],
  );

  const onHandleKeyDown = useCallback(
    (output: OutputType, event: KeyboardEvent<HTMLButtonElement>) => {
      // @hello-pangea/dnd's keyboard sensor owns the key when it can lift the row; this fallback
      // keeps `Space` + arrows working where the sensor cannot measure the list (jsdom unit tests).
      if (event.defaultPrevented) return;
      const active = keyboardRef.current;

      if (event.key === ' ' || event.key === 'Spacebar') {
        if (!active) {
          if (pendingRef.current) return;
          event.preventDefault();
          keyboardRef.current = { id: output.id, original: typesRef.current };
          setKeyboardDraggingId(output.id);
          return;
        }
        if (active.id !== output.id) return;
        event.preventDefault();
        keyboardRef.current = null;
        setKeyboardDraggingId(null);
        if (!sameOrder(typesRef.current, active.original)) void save(typesRef.current);
        return;
      }

      if (!active || active.id !== output.id) return;

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const next = moveWithinStep(typesRef.current, output, event.key === 'ArrowUp' ? -1 : 1);
        if (next) setTypes(next);
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        setTypes(active.original);
        keyboardRef.current = null;
        setKeyboardDraggingId(null);
      }
    },
    [save],
  );

  return {
    types,
    pending,
    draggingId,
    keyboardDraggingId,
    canMoveUp: (output) => moveInMenu(types, output, -1) !== null,
    canMoveDown: (output) => moveInMenu(types, output, 1) !== null,
    moveUp: (output) => move(output, -1),
    moveDown: (output) => move(output, 1),
    onDragStart,
    onDragEnd,
    onHandleKeyDown,
  };
}
