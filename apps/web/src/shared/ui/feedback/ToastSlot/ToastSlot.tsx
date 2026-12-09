import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Box } from '@mantine/core';
import { useToastSlot } from '../ToastProvider';
import classes from './ToastSlot.module.css';

export interface ToastSlotProps {
  /** Reserved for a caller's markup; the slot only reserves the band's space. */
  children?: ReactNode;
}

/** The nearest ancestor that scrolls vertically — the dialog's own content box. */
function scrollParentOf(node: HTMLElement | null): HTMLElement | null {
  let el = node?.parentElement ?? null;
  while (el) {
    const overflowY = getComputedStyle(el).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return el;
    el = el.parentElement;
  }
  return null;
}

/**
 * The reserved status band an editor `Modal` gives its toasts (`REQ-channel-015`, docs/ui-guide.md
 * §4, `RULE-layers`).
 *
 * A fixed page toast in the viewport's bottom-right corner lands on whatever the dialog draws
 * there — the confirm buttons on a full screen phone dialog, the last field of a tall desktop one
 * — so while a modal is open the toasts it raises render in this band instead, directly under the
 * modal header.
 *
 * The band is two things, and both are needed to make the guarantee real:
 *
 * 1. **Reserved space in the dialog.** The spacer is the dialog body's first row, and its height is
 *    the region's height, so the form below is pushed down and a toast can never cover a control
 *    (ui-checklist C4 — a toast must never intersect an open dialog's controls).
 * 2. **The region itself, one layer away.** The live region renders into a fixed-position layer
 *    placed over that spacer. The layer is portalled beside the dialog rather than into its subtree
 *    because the toast's own `Dismiss notification` control belongs to the toast: nesting the
 *    region inside `[role="dialog"]` would put a control under the toast that the dialog then had to
 *    keep clear of. It sits above the modal overlay, so dismissing a toast is never a click outside
 *    the dialog.
 *
 * Reserving the row changes the dialog's height, and a `centered` dialog re-centres from that — so
 * the band's own position moves as a *result* of reserving it, twice over (grow, then re-centre).
 * The layer therefore follows the spacer instead of trusting one measurement: while a toast is on
 * screen the slot re-measures on every animation frame, which tracks any layout the dialog performs
 * (its own re-centring, a sibling card arriving, a resize) with no stale frame for an oracle to read.
 *
 * A new toast also returns the dialog to the band: the band is the body's first row, so the body
 * scrolls back to its top and the toast lands directly under the header with the form below it.
 *
 * The reader sees the same `role="status"` region, the same `TID.toastItem` items and the same
 * `data-status` values as a page-level toast. With no editor modal open the region stays in its
 * usual bottom-right corner.
 */
export function ToastSlot({ children }: ToastSlotProps): ReactNode {
  const { registerSlot, active } = useToastSlot();
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const hadToast = useRef(false);

  const sync = useCallback(() => {
    const spacer = spacerRef.current;
    if (!spacer) return;

    // 1. Take the region's height and reserve it in the dialog's flow.
    const height = layer ? Math.round(layer.getBoundingClientRect().height) : 0;
    const nextHeight = `${height}px`;
    if (spacer.style.height !== nextHeight) spacer.style.height = nextHeight;

    // 2. Place the layer over the reserved row (the read below is the settled post-layout box).
    if (layer) {
      const rect = spacer.getBoundingClientRect();
      const top = `${Math.round(rect.top)}px`;
      const left = `${Math.round(rect.left)}px`;
      const width = `${Math.round(rect.width)}px`;
      if (layer.style.top !== top) layer.style.top = top;
      if (layer.style.left !== left) layer.style.left = left;
      if (layer.style.width !== width) layer.style.width = width;
    }

    // 3. A new toast brings the dialog back to the band, never over a field it had scrolled to.
    const hasToast = height > 0;
    if (hasToast && !hadToast.current) {
      const scroller = scrollParentOf(spacer);
      if (scroller) scroller.scrollTop = 0;
    }
    hadToast.current = hasToast;
  }, [layer]);

  /** Every change that can move the band re-runs the pass, and a toast keeps it running per frame. */
  useLayoutEffect(() => {
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    if (spacerRef.current) observer?.observe(spacerRef.current);
    if (layer) observer?.observe(layer);

    let frame = 0;
    if (active) {
      const follow = () => {
        sync();
        frame = requestAnimationFrame(follow);
      };
      frame = requestAnimationFrame(follow);
    }

    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync, true);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [sync, layer, active]);

  useEffect(() => (layer ? registerSlot(layer) : undefined), [layer, registerSlot]);

  return (
    <>
      {/* The reserved row: its height follows the region, so the form below always clears the toast. */}
      <Box ref={spacerRef} aria-hidden />
      {children}
      {typeof document === 'undefined'
        ? null
        : createPortal(<Box ref={setLayer} className={classes.layer} />, document.body)}
    </>
  );
}
