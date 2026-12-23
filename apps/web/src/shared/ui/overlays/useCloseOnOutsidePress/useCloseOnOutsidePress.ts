import { useEffect, useRef, type RefObject } from 'react';

export interface UseCloseOnOutsidePressOptions {
  /** Whether the open or editing region is currently active. */
  opened: boolean;
  /** Called when an outside press, outside keyboard focus move, or Escape closes the region. */
  onClose: () => void;
  /** Elements (or getters) whose subtrees count as inside the region. */
  regions: ReadonlyArray<RefObject<HTMLElement | null> | (() => HTMLElement | null)>;
  /**
   * Optional predicate for portaled layers owned by the region whose triggers lack `aria-controls`
   * (for example an `InfoTip` popover opened from inside the region).
   */
  isInsidePortal?: (target: Node) => boolean;
  /** Close on `Escape` while `opened` is true. @default true */
  closeOnEscape?: boolean;
}

function resolveRegion(
  entry: RefObject<HTMLElement | null> | (() => HTMLElement | null),
): HTMLElement | null {
  return typeof entry === 'function' ? entry() : entry.current;
}

/**
 * True when `target` sits inside any region element or inside a portaled layer linked via
 * `aria-controls` (or `isInsidePortal`).
 */
function targetIsInsideRegion(
  target: EventTarget | null,
  regions: UseCloseOnOutsidePressOptions['regions'],
  isInsidePortal?: (target: Node) => boolean,
): boolean {
  if (!(target instanceof Node)) return false;

  for (const entry of regions) {
    const region = resolveRegion(entry);
    if (!region) continue;
    if (region.contains(target)) return true;

    const controlled = region.matches('[aria-controls]')
      ? [region]
      : Array.from(region.querySelectorAll('[aria-controls]'));
    for (const trigger of controlled) {
      const id = trigger.getAttribute('aria-controls');
      if (!id) continue;
      const owned = document.getElementById(id);
      if (!owned) continue;
      if (owned.contains(target) || owned.parentElement?.contains(target)) return true;
    }
  }

  return Boolean(isInsidePortal?.(target));
}

/** True when a descendant inside any region currently owns an open popup (`aria-expanded="true"`). */
function hasOpenChildPopup(regions: UseCloseOnOutsidePressOptions['regions']): boolean {
  for (const entry of regions) {
    const region = resolveRegion(entry);
    if (!region) continue;
    const expanded = region.querySelector('[aria-expanded="true"]');
    if (expanded && expanded !== region) return true;
  }
  return false;
}

/**
 * Shared containment hook (`RULE-inside-press-keeps-open`): keeps an open or editing region open
 * across any pointer press inside it (including non-focusable children, labels, previews, and
 * padding where `blur` yields `relatedTarget: null`), and closes only on an explicit outside press,
 * keyboard focus moving outside the region, or `Escape`.
 */
export function useCloseOnOutsidePress({
  opened,
  onClose,
  regions,
  isInsidePortal,
  closeOnEscape = true,
}: UseCloseOnOutsidePressOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const regionsRef = useRef(regions);
  regionsRef.current = regions;

  const isInsidePortalRef = useRef(isInsidePortal);
  isInsidePortalRef.current = isInsidePortal;

  const pointerActiveRef = useRef(false);
  const pressedInsideRef = useRef(false);
  const escapeConsumedByChildRef = useRef(false);

  useEffect(() => {
    if (!opened) {
      pointerActiveRef.current = false;
      pressedInsideRef.current = false;
      escapeConsumedByChildRef.current = false;
      return undefined;
    }

    const isInside = (target: EventTarget | null) =>
      targetIsInsideRegion(target, regionsRef.current, isInsidePortalRef.current);

    const onPointerDown = (event: PointerEvent) => {
      pointerActiveRef.current = true;
      pressedInsideRef.current = isInside(event.target);
    };

    const onPointerCancel = () => {
      pointerActiveRef.current = false;
      pressedInsideRef.current = false;
    };

    const onClick = (event: MouseEvent) => {
      const wasPointerDown = pointerActiveRef.current;
      const pressedInside = pressedInsideRef.current;
      pointerActiveRef.current = false;
      pressedInsideRef.current = false;
      if (wasPointerDown && pressedInside) return;
      if (!isInside(event.target)) {
        onCloseRef.current();
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (pointerActiveRef.current) return;
      if (!isInside(event.target)) {
        onCloseRef.current();
      }
    };

    const onFocusOut = (event: FocusEvent) => {
      if (pointerActiveRef.current) return;
      if (!isInside(event.target)) return;
      const next = event.relatedTarget as Node | null;
      if (next) {
        if (!isInside(next)) onCloseRef.current();
        return;
      }
      // A connected target losing focus to null without a pointer gesture (e.g. programmatic blur)
      // moved focus out of the region; an unmounted target is handled by React re-renders.
      if (event.target instanceof Node && event.target.isConnected) {
        onCloseRef.current();
      }
    };

    const onKeyDownCapture = (event: KeyboardEvent) => {
      pointerActiveRef.current = false;
      pressedInsideRef.current = false;
      escapeConsumedByChildRef.current =
        closeOnEscape && event.key === 'Escape' && hasOpenChildPopup(regionsRef.current);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (closeOnEscape && event.key === 'Escape') {
        if (escapeConsumedByChildRef.current) {
          escapeConsumedByChildRef.current = false;
          return;
        }
        onCloseRef.current();
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointercancel', onPointerCancel, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('keydown', onKeyDownCapture, true);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointercancel', onPointerCancel, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('keydown', onKeyDownCapture, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [opened, closeOnEscape]);
}
