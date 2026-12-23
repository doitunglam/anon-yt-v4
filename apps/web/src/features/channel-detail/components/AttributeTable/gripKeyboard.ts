import type { KeyboardEvent } from 'react';

/**
 * Keyboard reorder on a drag grip (`RULE-reorder`): ArrowUp / ArrowDown move the row one place and
 * keep focus on the same grip (React re-inserts the moved node, which blurs it in Chromium).
 */
export function onGripKeyDown(
  event: KeyboardEvent<HTMLElement>,
  draggableId: string,
  move: (direction: -1 | 1) => void,
): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  event.stopPropagation();
  move(event.key === 'ArrowUp' ? -1 : 1);
  requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>(
        `[data-rfd-drag-handle-draggable-id="${CSS.escape(draggableId)}"]`,
      )
      ?.focus({ preventScroll: false });
  });
}
