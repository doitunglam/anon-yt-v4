import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { DropResult } from '@hello-pangea/dnd';
import type { ChannelDetail, OutputType, StepId } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import {
  moveInKeyboard,
  moveInDrop,
  samePlanOrder,
  positionAnnouncement,
} from '../../model/outputPlanReorderModel';
export { isAnyStepKind } from '../../model/outputPlanReorderModel';
import { useChannelWrites, type ChannelWrites } from '../useChannelWrites';
import type { PassivePlanCommit } from '../usePassivePlanCommit';
import { planEdits } from '../../model/planDraft';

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
  /** When given, a reorder is a passive submit batched with the page's other passive changes. */
  passive?: PassivePlanCommit,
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
    // A keyboard or pointer move in progress is the owner's current order; a background read must
    // not undo it.
    if (keyboardRef.current || draggingRef.current) return;
    lastPlanRef.current = channel.outputPlan;
    setTypes(channel.outputPlan.types);
  }, [channel.id, channel.outputPlan]);

  const save = useCallback(
    async (next: OutputType[], movedId: string) => {
      if (passive) {
        passive.edit(planEdits.setOrder(next, movedId));
        return;
      }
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
            success: 'Output plan saved',
            errorPrefix: 'Could not save output plan',
          },
        );
        if (!result?.ok) setTypes(channelRef.current.outputPlan.types);
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [passive, updatePlan, writes],
  );

  const apply = useCallback(
    (next: OutputType[], movedId: string) => {
      if (busyRef.current) return;
      setTypes(next);
      void save(next, movedId);
    },
    [save],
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
      if (
        !destination ||
        (source.droppableId === destination.droppableId && source.index === destination.index)
      ) {
        if (lastPlanRef.current !== channelRef.current.outputPlan) {
          lastPlanRef.current = channelRef.current.outputPlan;
          setTypes(channelRef.current.outputPlan.types);
        }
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
        const restore =
          lastPlanRef.current === channelRef.current.outputPlan
            ? active.original
            : channelRef.current.outputPlan.types;
        lastPlanRef.current = channelRef.current.outputPlan;
        if (!samePlanOrder(typesRef.current, restore)) {
          setTypes(restore);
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
    onDragStart,
    onDragEnd,
    onHandleKeyDown,
  };
}
