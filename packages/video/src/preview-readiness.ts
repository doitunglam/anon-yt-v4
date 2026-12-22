/**
 * The `data-preview-painted` readiness contract (`REQ-video-ui-007` M2, Playbook PR #9).
 *
 * A composition root marks itself painted only when what a capture would see is really there:
 * fonts have loaded, the active frame has mounted text and at least one `[data-beat]` marker that
 * nothing inside the composition hides (`display: none`, `visibility: hidden`, `opacity: 0`), and
 * the enclosing player frame (`[data-preview-frame]`) is not buffering. The mark is removed again as
 * soon as any of those stops being true, so a capture never reads a stale signal.
 */

/**
 * True when nothing between `element` and the composition `root` (both included) hides it: a beat
 * that has not entered yet (`opacity: 0`) is not painted content. The player's own wrappers above the
 * root are the capture's concern (`apps/web/visual/engine_scripts/onReady.cjs` checks every ancestor
 * and the frame's bounds before a screenshot).
 */
export function hasVisibleAncestors(element: Element, root: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const opacity = style.opacity === '' ? 1 : Number(style.opacity);
    if (style.display === 'none' || style.visibility === 'hidden' || opacity <= 0) return false;
    if (node === root) break;
  }
  return true;
}

/** The current readiness of one composition root, without fonts (the caller awaits them). */
export function isPreviewContentReady(content: HTMLElement, requireBeat: boolean): boolean {
  if (!content.isConnected) return false;
  const frame = content.closest('[data-preview-frame]');
  if (frame?.getAttribute('data-preview-buffering') === 'true') return false;
  if (requireBeat) {
    const beat = content.querySelector('[data-beat]');
    if (!beat || !hasVisibleAncestors(beat, content)) return false;
  }
  const texts = Array.from(content.querySelectorAll('*')).filter(
    (element) =>
      element.children.length === 0 && (element.textContent?.trim().length ?? 0) > 0,
  );
  return texts.some((element) => hasVisibleAncestors(element, content));
}

/**
 * Keeps `data-preview-painted="true"` on `content` exactly while it is ready. Re-checks after fonts
 * load and whenever the enclosing frame's buffering state changes. Returns the cleanup.
 */
export function trackPreviewPainted(content: HTMLElement, requireBeat: boolean): () => void {
  let active = true;
  const update = () => {
    if (!active) return;
    if (isPreviewContentReady(content, requireBeat)) {
      content.setAttribute('data-preview-painted', 'true');
    } else {
      content.removeAttribute('data-preview-painted');
    }
  };
  const fontsReady: Promise<unknown> = document.fonts?.ready ?? Promise.resolve();
  void fontsReady.then(update);

  const frame = content.closest('[data-preview-frame]');
  const observer =
    frame && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => void fontsReady.then(update))
      : null;
  observer?.observe(frame!, { attributes: true, attributeFilter: ['data-preview-buffering'] });

  return () => {
    active = false;
    observer?.disconnect();
    content.removeAttribute('data-preview-painted');
  };
}
