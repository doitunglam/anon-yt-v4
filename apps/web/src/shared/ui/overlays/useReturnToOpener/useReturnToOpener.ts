import { useEffect, useRef } from 'react';

/**
 * Puts focus back when an editor closes: on the control that opened it, or on the header's
 * `Edit <entity>` when that control is gone, as an `Add value` link is once its value is saved.
 * The link can leave the page a moment after the close, so its removal is watched for too.
 *
 * Returns the callback that remembers the opener; call it where the editor is opened.
 */
export function useReturnToOpener(opened: boolean, editLabel: string): () => void {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (opened) {
      wasOpen.current = true;
      return undefined;
    }
    if (!wasOpen.current) return undefined;
    wasOpen.current = false;

    const from = opener.current;
    const focusEdit = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('header button'))
        .find((button) => button.textContent === editLabel)
        ?.focus({ preventScroll: true });
    if (!from?.isConnected) {
      focusEdit();
      return undefined;
    }
    from.focus({ preventScroll: true });
    const observer = new MutationObserver(() => {
      if (from.isConnected) return;
      observer.disconnect();
      if (document.activeElement === document.body) focusEdit();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [opened, editLabel]);

  return () => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
  };
}
