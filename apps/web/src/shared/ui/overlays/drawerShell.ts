import type { SyntheticEvent } from 'react';
import classes from './drawerShell.module.css';

/** The shared panel and body classes of a drawer (`drawerShell.module.css`). */
export const drawerShell = { content: classes.content!, body: classes.body! } as const;

const swallow = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/**
 * A panel that is sliding out takes no more presses: one that lands on it leaves focus where the
 * close put it and does nothing. The panel stays in the way (unlike `inert`, which would let the
 * press through to the page control underneath). Goes on `Drawer.Content`.
 */
export function leavingPanelProps(opened: boolean) {
  return opened ? {} : { onMouseDownCapture: swallow, onClickCapture: swallow };
}
