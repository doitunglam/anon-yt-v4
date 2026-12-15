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
  while (el) {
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
  const [band, setBand] = useState<HTMLDivElement | null>(null);
  const hadToast = useRef(false);

  useEffect(() => (band ? registerSlot(band) : undefined), [band, registerSlot]);

  // A new toast brings the dialog back to the band, never leaving it above a field scrolled to.
  useLayoutEffect(() => {
    if (active && !hadToast.current) {
      const scroller = scrollParentOf(band);
      if (scroller) scroller.scrollTop = 0;
    }
    hadToast.current = active;
  }, [active, band]);

  return (
    <>
      <Box ref={setBand} className={classes.band} />
      {children}
    </>
  );
}
