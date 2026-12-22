import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Box } from '@mantine/core';
import { useToastSlot } from '../ToastProvider';
import classes from './ToastSlot.module.css';

export interface ToastSlotProps {
  /** Reserved for a caller's markup; the slot only hosts the band. */
  children?: ReactNode;
}

/** The nearest ancestor that scrolls vertically — the dialog's own content box. */
function scrollParentOf(node: HTMLElement | null): HTMLElement | null {
  let el = node?.parentElement ?? null;
  while (el && el !== document.body && el !== document.documentElement) {
    const overflowY = getComputedStyle(el).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return el;
    el = el.parentElement;
  }
  return null;
}

/**
 * The reserved status band an editor `Modal` gives its toasts (`REQ-channel-015`, docs/ui-guide.md
 * §4, `RULE-layers`, ui-checklist C4).
 *
 * A fixed page toast in the viewport's bottom-right corner lands on whatever the dialog draws
 * there — the confirm buttons on a full screen phone dialog, the last field of a tall desktop one
 * — so while a modal is open the toasts it raises render in this band instead, directly under the
 * modal header.
 *
 * The band is the dialog body's first row, and the toast region renders **inside** it, in the
 * dialog's own flow: the region's height is the band's height, so the form below is pushed down and
 * a toast can never cover a control, and the region is a descendant of `[role="dialog"]`. That
 * second part is what makes the toast heard: while an `aria-modal` dialog is open, everything
 * outside it is inert to assistive technology, so a live region beside the dialog (as it once was,
 * portalled to `document.body`) may never be announced (`REQ-video-ui-008` M2, M4).
 *
 * A new toast also returns the dialog to the band: the body scrolls back to its top, so the toast
 * lands directly under the header with the form below it.
 *
 * The reader sees the same `role="status"` region, the same `TID.toastItem` items and the same
 * `data-status` values as a page-level toast. With no editor modal open the region stays in its
 * usual bottom-right corner.
 */
export function ToastSlot({ children }: ToastSlotProps): ReactNode {
  const { registerSlot, active } = useToastSlot();
  const bandRef = useRef<HTMLDivElement | null>(null);
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  const hadToast = useRef(false);

  useEffect(() => (region ? registerSlot(region) : undefined), [region, registerSlot]);

  // Whole pixels: the band takes the region's height rounded, so the form below never sits on a
  // half-pixel row, and the toast itself is snapped to the pixel grid (position and width), so its
  // text and border stay crisp in a centred dialog whose edges fall between pixels.
  useLayoutEffect(() => {
    const band = bandRef.current;
    if (!band || !region) return undefined;
    const sync = () => {
      const rect = region.getBoundingClientRect();
      const next = `${Math.round(rect.height)}px`;
      if (band.style.height !== next) band.style.height = next;
      const bandRect = band.getBoundingClientRect();
      const dx = Math.round(bandRect.left) - bandRect.left;
      const dy = Math.round(bandRect.top) - bandRect.top;
      const left = `${dx.toFixed(3)}px`;
      const top = `${dy.toFixed(3)}px`;
      if (region.style.left !== left) region.style.left = left;
      if (region.style.top !== top) region.style.top = top;
      const width = `${Math.round(bandRect.width)}px`;
      if (region.style.width !== width) region.style.width = width;
    };
    sync();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(region);
    observer?.observe(band);
    // Reserving the band re-centres a centred dialog, which moves the band after this pass: while a
    // toast is up the snap follows every frame, so it never keeps a stale sub-pixel offset.
    let frame = 0;
    if (active) {
      const follow = () => {
        sync();
        frame = requestAnimationFrame(follow);
      };
      frame = requestAnimationFrame(follow);
    }
    return () => {
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [region, active]);

  // A new toast brings the dialog back to the band, never leaving it above a field scrolled to.
  useLayoutEffect(() => {
    if (active && !hadToast.current) {
      const scroller = scrollParentOf(bandRef.current);
      if (scroller) scroller.scrollTop = 0;
    }
    hadToast.current = active;
  }, [active]);

  return (
    <>
      <Box ref={bandRef} className={classes.band}>
        <Box ref={setRegion} className={classes.region} />
      </Box>
      {children}
    </>
  );
}
