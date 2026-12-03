import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { DropResult } from '@hello-pangea/dnd';
import type { ChannelDetail, OutputKindId, OutputType, StepId } from '@aio/contract';
import { useApi } from '../../shared/api';
import { useChannelWrites, type ChannelWrites } from './useChannelWrites';
import { STEP_LABELS, reorderToastMessage } from './channelDetailLabels';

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

/**
 * The plan after one keyboard arrow move:
 * - Fixed-step kinds swap with their neighbour inside their own step.
 * - `'any'`-step kinds swap within the step and cross step boundaries at the start/end of a step.
 */
function moveInKeyboard(
  types: readonly OutputType[],
  output: OutputType,
  direction: -1 | 1,
): OutputType[] | null {
  if (isAnyStepKind(output.kind)) {
    return moveInMenu(types, output, direction);
  }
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

function samePlanOrder(first: readonly OutputType[], second: readonly OutputType[]): boolean {
  return (
    first.length === second.length &&
    first.every(
      (output, index) => output.id === second[index]?.id && output.step === second[index]?.step,
    )
  );
}

function positionAnnouncement(types: readonly OutputType[], outputId: string): string {
  const moved = types.find((candidate) => candidate.id === outputId);
  if (!moved) return '';
  const stepItems = types.filter((candidate) => candidate.step === moved.step);
  const pos = stepItems.findIndex((candidate) => candidate.id === outputId) + 1;
  return `Moved ${moved.name} to position ${pos} of ${stepItems.length} in ${STEP_LABELS[moved.step]}.`;
}

export interface OutputPlanReorder {
  /** The plan the card renders: the server order plus the owner's optimistic reorder. */
  types: OutputType[];
  /** True while a reorder write is in flight (`REQ-channel-018` M1). */
  pending: boolean;
  /** The output currently lifted by pointer or touch DnD, if any. */
  draggingId: string | null;
  /** The output currently lifted by the keyboard handler, if any. */
  keyboardDraggingId: string | null;
  /** The output whose drag handle needs focus restored after a DOM reorder, and sequence number. */
  focusTarget: { id: string; seq: number } | null;
  /** Screen-reader live-region text for keyboard lift/move/drop/cancel. */
  announcement: string;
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
 * Pointer/touch drag runs through `@hello-pangea/dnd`, while keyboard drag (`Space`/`Enter` lift,
 * `ArrowUp`/`ArrowDown` move, `Space`/`Enter` drop, `Escape` cancel) runs directly on the handle
 * `IconAction` with `VisuallyHidden` live-region announcements. Every reorder applies optimistically
 * and saves through `channels.updateOutputPlan` with `basePlan` CAS and `useActionToast`; a
 * rejected write — including `CONFLICT` — restores the server-confirmed order and re-reads the
 * channel (`REQ-channel-030` M5).
 */
export function useOutputPlanReorder(
  channel: ChannelDetail,
  writePending = false,
  sharedWrites?: ChannelWrites,
): OutputPlanReorder {
  const { orpc } = useApi();
  const localWrites = useChannelWrites(channel.id);
  const writes = sharedWrites ?? localWrites;
  const updatePlan = useMutation(orpc.channels.updateOutputPlan.mutationOptions());

  const [types, setTypes] = useState<OutputType[]>(channel.outputPlan.types);
  const [pending, setPending] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [keyboardDraggingId, setKeyboardDraggingId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string; seq: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const channelRef = useRef(channel);
  channelRef.current = channel;
  const typesRef = useRef(types);
  typesRef.current = types;
  const pendingRef = useRef(false);
  pendingRef.current = pending;
  const busyRef = useRef(false);
  busyRef.current = writePending || pending;
  const keyboardRef = useRef<{ id: string; original: OutputType[] } | null>(null);
  const draggingRef = useRef<string | null>(null);
  const lastChannelIdRef = useRef(channel.id);
  const lastPlanRef = useRef(channel.outputPlan);

  useEffect(() => {
    if (lastChannelIdRef.current !== channel.id) {
      lastChannelIdRef.current = channel.id;
      keyboardRef.current = null;
      draggingRef.current = null;
      setDraggingId(null);
      setKeyboardDraggingId(null);
      setFocusTarget(null);
      setAnnouncement('');
    }
    if (lastPlanRef.current === channel.outputPlan) return;
    lastPlanRef.current = channel.outputPlan;
    // A keyboard or pointer move in progress is the owner's current order; a background read must
    // not undo it.
    if (keyboardRef.current || draggingRef.current) return;
    setTypes(channel.outputPlan.types);
  }, [channel.id, channel.outputPlan]);

  const save = useCallback(
    async (next: OutputType[], movedId: string) => {
      if (pendingRef.current) return;
      const base = channelRef.current;
      pendingRef.current = true;
      setPending(true);
      try {
        const result = await writes.runAttempt(
          async () => {
            const updated = await updatePlan.mutateAsync({
              channelId: base.id,
              types: next,
              salvage: base.outputPlan.salvage,
              basePlan: base.outputPlan,
            });
            await writes.applyUpdatedChannel(updated);
            return updated;
          },
          {
            pending: 'Saving output plan…',
            success: (result) => reorderToastMessage(result.outputPlan.types, movedId),
            errorPrefix: 'Save failed',
          },
        );
        if (!result?.ok) setTypes(channelRef.current.outputPlan.types);
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [updatePlan, writes],
  );

  const apply = useCallback(
    (next: OutputType[], movedId: string) => {
      if (busyRef.current) return;
      setTypes(next);
      void save(next, movedId);
    },
    [save],
  );

  const move = useCallback(
    (output: OutputType, direction: -1 | 1) => {
      const next = moveInMenu(typesRef.current, output, direction);
      if (next) apply(next, output.id);
    },
    [apply],
  );

  const onDragStart = useCallback((draggableId: string) => {
    draggingRef.current = draggableId;
    setDraggingId(draggableId);
  }, []);

  const onDragEnd = useCallback(
    (result: DropResult) => {
      draggingRef.current = null;
      setDraggingId(null);
      if (busyRef.current) return;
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
      if (next) apply(next, moved.id);
    },
    [apply],
  );

  const onHandleKeyDown = useCallback(
    (output: OutputType, event: KeyboardEvent<HTMLButtonElement>) => {
      const current = typesRef.current.find((candidate) => candidate.id === output.id) ?? output;
      const active = keyboardRef.current;

      if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
        event.preventDefault();
        if (!active) {
          if (busyRef.current) return;
          keyboardRef.current = { id: current.id, original: typesRef.current };
          setKeyboardDraggingId(current.id);
          setAnnouncement(
            `Picked up ${current.name}. Use arrow keys to move, Space or Enter to drop, Escape to cancel.`,
          );
          return;
        }
        if (active.id !== current.id) return;
        keyboardRef.current = null;
        setKeyboardDraggingId(null);
        setAnnouncement(`Dropped ${current.name}.`);
        if (!samePlanOrder(typesRef.current, active.original)) {
          void save(typesRef.current, current.id);
        }
        return;
      }

      if (!active || active.id !== current.id) return;

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        const next = moveInKeyboard(typesRef.current, current, direction);
        if (!next) {
          setAnnouncement(
            `${current.name} cannot move ${direction === -1 ? 'up' : 'down'} further.`,
          );
          return;
        }
        setTypes(next);
        setFocusTarget((prev) => ({ id: current.id, seq: (prev?.seq ?? 0) + 1 }));
        setAnnouncement(positionAnnouncement(next, current.id));
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        if (!samePlanOrder(typesRef.current, active.original)) {
          setTypes(active.original);
          setFocusTarget((prev) => ({ id: current.id, seq: (prev?.seq ?? 0) + 1 }));
        }
        keyboardRef.current = null;
        setKeyboardDraggingId(null);
        setAnnouncement(`Cancelled reordering ${current.name}.`);
      }
    },
    [save],
  );

  return {
    types,
    pending,
    draggingId,
    keyboardDraggingId,
    focusTarget,
    announcement,
    canMoveUp: (output) => moveInMenu(types, output, -1) !== null,
    canMoveDown: (output) => moveInMenu(types, output, 1) !== null,
    moveUp: (output) => move(output, -1),
    moveDown: (output) => move(output, 1),
    onDragStart,
    onDragEnd,
    onHandleKeyDown,
  };
}
