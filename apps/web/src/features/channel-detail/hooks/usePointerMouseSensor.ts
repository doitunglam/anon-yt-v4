import { useCallback, useLayoutEffect, useRef } from 'react';
import type { FluidDragActions, PreDragActions, Sensor, SensorAPI } from '@hello-pangea/dnd';

const PRIMARY_MOUSE_BUTTON = 0;
const SLOPPY_CLICK_THRESHOLD = 5;

interface Point {
  x: number;
  y: number;
}

type MouseSensorPhase =
  | { type: 'IDLE' }
  | { type: 'PENDING'; point: Point; actions: PreDragActions }
  | { type: 'DRAGGING'; actions: FluidDragActions }
  | { type: 'DROPPING'; actions: FluidDragActions; rafId: number };

const IDLE_PHASE: MouseSensorPhase = { type: 'IDLE' };

function exceedsSloppyClickThreshold(origin: Point, next: Point): boolean {
  return (
    Math.abs(next.x - origin.x) >= SLOPPY_CLICK_THRESHOLD ||
    Math.abs(next.y - origin.y) >= SLOPPY_CLICK_THRESHOLD
  );
}

function blockNextClick(): void {
  const prevent = (event: MouseEvent) => {
    event.preventDefault();
  };
  const options: AddEventListenerOptions = { capture: true, once: true, passive: false };
  window.addEventListener('click', prevent, options);
  // If reparenting swallows the click, detach on the next task so an unrelated future click stays untouched.
  window.setTimeout(() => {
    window.removeEventListener('click', prevent, options);
  });
}

/**
 * Mouse sensor for `@hello-pangea/dnd` that flushes the final pointer move before dropping.
 *
 * `@hello-pangea/dnd`'s `useSensorMarshal` wraps `FluidDragActions.move` in `rafSchd` and calls
 * `move.cancel()` inside `drop()`. The library's stock `useMouseSensor` calls `drop()`
 * synchronously inside `mouseup`, discarding every move queued in the current animation frame
 * whenever pointer movement and release finish within one frame (common in Playwright drags and
 * fast pointer flicks). Lifting from the initial `mousedown` point and deferring `drop()` by one
 * `requestAnimationFrame` lets the queued `move` dispatch first (rAF callbacks run FIFO), while
 * still blocking the trailing `click` synchronously on `mouseup`.
 */
export const usePointerMouseSensor: Sensor = (api: SensorAPI) => {
  const phaseRef = useRef<MouseSensorPhase>(IDLE_PHASE);
  const unbindRef = useRef<() => void>(() => {});
  const startListeningRef = useRef<() => void>(() => {});
  const pendingMoveRafRef = useRef<number | null>(null);

  const queueMoveSync = useCallback(() => {
    if (pendingMoveRafRef.current !== null) return;
    pendingMoveRafRef.current = window.requestAnimationFrame(() => {
      pendingMoveRafRef.current = null;
    });
  }, []);

  const resetToIdle = useCallback((relisten: boolean) => {
    const current = phaseRef.current;
    if (current.type === 'DROPPING') {
      window.cancelAnimationFrame(current.rafId);
    }
    if (pendingMoveRafRef.current !== null) {
      window.cancelAnimationFrame(pendingMoveRafRef.current);
      pendingMoveRafRef.current = null;
    }
    phaseRef.current = IDLE_PHASE;
    unbindRef.current();
    unbindRef.current = () => {};
    if (relisten) {
      startListeningRef.current();
    }
  }, []);

  const forceStop = useCallback(() => {
    if (phaseRef.current.type === 'IDLE') return;
    resetToIdle(true);
  }, [resetToIdle]);

  const cancel = useCallback(() => {
    const current = phaseRef.current;
    if (current.type === 'IDLE') return;
    resetToIdle(true);
    if (current.type === 'PENDING') {
      if (current.actions.isActive()) current.actions.abort();
      return;
    }
    if (current.actions.isActive()) {
      current.actions.cancel({ shouldBlockNextClick: true });
    }
  }, [resetToIdle]);

  const bindDraggingListeners = useCallback(() => {
    const onMouseMove = (event: MouseEvent) => {
      if (event.button !== PRIMARY_MOUSE_BUTTON) return;
      const point: Point = { x: event.clientX, y: event.clientY };
      const current = phaseRef.current;

      if (current.type === 'DRAGGING') {
        event.preventDefault();
        current.actions.move(point);
        queueMoveSync();
        return;
      }

      if (current.type !== 'PENDING') return;
      if (!exceedsSloppyClickThreshold(current.point, point)) return;

      event.preventDefault();
      // Lift at the mousedown origin and forward `point` via `move` so single-step jumps still
      // produce the full displacement offset instead of lifting at the destination with zero offset.
      const actions = current.actions.fluidLift(current.point);
      actions.move(point);
      queueMoveSync();
      phaseRef.current = { type: 'DRAGGING', actions };
    };

    const onMouseUp = (event: MouseEvent) => {
      const current = phaseRef.current;
      if (current.type !== 'DRAGGING') {
        cancel();
        return;
      }
      event.preventDefault();
      blockNextClick();
      unbindRef.current();
      unbindRef.current = () => {};

      const { actions } = current;
      if (pendingMoveRafRef.current === null) {
        phaseRef.current = IDLE_PHASE;
        startListeningRef.current();
        if (actions.isActive()) {
          actions.drop({ shouldBlockNextClick: false });
        }
        return;
      }
      const rafId = window.requestAnimationFrame(() => {
        if (phaseRef.current.type !== 'DROPPING') return;
        phaseRef.current = IDLE_PHASE;
        startListeningRef.current();
        if (actions.isActive()) {
          actions.drop({ shouldBlockNextClick: false });
        }
      });
      phaseRef.current = { type: 'DROPPING', actions, rafId };
    };

    const onMouseDown = () => {
      if (phaseRef.current.type === 'DRAGGING') {
        // Non-primary mouse button pressed mid-drag cancels cleanly.
        cancel();
        return;
      }
      cancel();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (phaseRef.current.type === 'PENDING') {
        cancel();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
      }
    };

    const onWindowScroll = () => {
      if (phaseRef.current.type === 'PENDING') cancel();
    };

    const onForceDown = (event: Event) => {
      const current = phaseRef.current;
      if (current.type !== 'PENDING' && current.type !== 'DRAGGING') return;
      if (current.actions.shouldRespectForcePress()) {
        cancel();
        return;
      }
      event.preventDefault();
    };

    const captureOpts: AddEventListenerOptions = { capture: true, passive: false };
    const scrollOpts: AddEventListenerOptions = { capture: false, passive: true };

    window.addEventListener('mousemove', onMouseMove, captureOpts);
    window.addEventListener('mouseup', onMouseUp, captureOpts);
    window.addEventListener('mousedown', onMouseDown, captureOpts);
    window.addEventListener('keydown', onKeyDown as unknown as EventListener, captureOpts);
    window.addEventListener('resize', cancel, captureOpts);
    window.addEventListener('scroll', onWindowScroll, scrollOpts);
    window.addEventListener('webkitmouseforcedown', onForceDown, captureOpts);
    document.addEventListener('visibilitychange', cancel, captureOpts);

    unbindRef.current = () => {
      window.removeEventListener('mousemove', onMouseMove, captureOpts);
      window.removeEventListener('mouseup', onMouseUp, captureOpts);
      window.removeEventListener('mousedown', onMouseDown, captureOpts);
      window.removeEventListener('keydown', onKeyDown as unknown as EventListener, captureOpts);
      window.removeEventListener('resize', cancel, captureOpts);
      window.removeEventListener('scroll', onWindowScroll, scrollOpts);
      window.removeEventListener('webkitmouseforcedown', onForceDown, captureOpts);
      document.removeEventListener('visibilitychange', cancel, captureOpts);
    };
  }, [cancel, queueMoveSync]);

  startListeningRef.current = useCallback(() => {
    const captureOpts: AddEventListenerOptions = { capture: true, passive: false };

    const onMouseDown = (event: MouseEvent) => {
      if (phaseRef.current.type !== 'IDLE') return;
      if (event.defaultPrevented || event.button !== PRIMARY_MOUSE_BUTTON) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

      const draggableId = api.findClosestDraggableId(event);
      if (!draggableId) return;

      const actions = api.tryGetLock(draggableId, forceStop, { sourceEvent: event });
      if (!actions) return;

      event.preventDefault();
      unbindRef.current();
      phaseRef.current = {
        type: 'PENDING',
        point: { x: event.clientX, y: event.clientY },
        actions,
      };
      bindDraggingListeners();
    };

    const onForceWillBegin = (event: Event) => {
      if (event.defaultPrevented) return;
      const draggableId = api.findClosestDraggableId(event);
      if (!draggableId) return;
      const options = api.findOptionsForDraggable(draggableId);
      if (!options || options.shouldRespectForcePress || !api.canGetLock(draggableId)) return;
      event.preventDefault();
    };

    window.addEventListener('mousedown', onMouseDown, captureOpts);
    window.addEventListener('webkitmouseforcewillbegin', onForceWillBegin, captureOpts);
    unbindRef.current = () => {
      window.removeEventListener('mousedown', onMouseDown, captureOpts);
      window.removeEventListener('webkitmouseforcewillbegin', onForceWillBegin, captureOpts);
    };
  }, [api, bindDraggingListeners, forceStop]);

  useLayoutEffect(() => {
    startListeningRef.current();
    return () => {
      resetToIdle(false);
    };
  }, [resetToIdle]);
};
