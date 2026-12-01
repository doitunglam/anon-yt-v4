import { useEffect, useSyncExternalStore } from 'react';
import type { AssistantItemRef } from './types';

/**
 * The item the page under the router is showing, shared with the assistant surface.
 *
 * Item pages are features and the assistant is another feature, so they never import each other
 * (`AGENTS.md` → Layer Rules: `routes` → `features` → `shared`). A page publishes `{ kind, id, title }`
 * into this store; the root layout — the one place allowed to import a feature — composes the
 * `Ask Assistant` button, the `Proposed change` badge, and the one shared panel from it
 * (REQ-ai-support-001 M1, M3).
 *
 * A store rather than a context keeps a page that unmounts during navigation from clearing an item
 * that the page taking its place has already claimed: every registration carries its own token and
 * only removes itself.
 */

interface Registration {
  token: symbol;
  item: AssistantItemRef;
}

let registration: Registration | null = null;
let currentItem: AssistantItemRef | null = null;
const listeners = new Set<() => void>();

function snapshot(): AssistantItemRef | null {
  return currentItem;
}

function emit(): void {
  const next = registration?.item ?? null;
  // The snapshot must keep reference identity while nothing changed, or every read re-renders.
  if (
    next !== currentItem &&
    (next === null ||
      currentItem === null ||
      next.kind !== currentItem.kind ||
      next.id !== currentItem.id ||
      next.title !== currentItem.title)
  ) {
    currentItem = next;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Publishes the item one page shows; the returned function clears it only if it is still ours. */
export function registerAssistantItem(item: AssistantItemRef): () => void {
  const token = Symbol('assistant-item');
  registration = { token, item };
  emit();
  return () => {
    if (registration?.token !== token) return;
    registration = null;
    emit();
  };
}

/** The item the current page publishes, or `null` on a page that is not an item page. */
export function getAssistantItem(): AssistantItemRef | null {
  return snapshot();
}

/**
 * A page's hook: publishes its item for as long as it is mounted. The dependencies are the item's
 * own fields, so a refetched detail with the same identity never re-registers and never flickers.
 */
export function useAssistantItem(item: AssistantItemRef | null): void {
  const kind = item?.kind;
  const id = item?.id;
  const title = item?.title;
  useEffect(() => {
    if (kind === undefined || id === undefined || title === undefined) return;
    return registerAssistantItem({ kind, id, title });
  }, [kind, id, title]);
}

/** The currently published item as reactive state, for the root layout. */
export function useCurrentAssistantItem(): AssistantItemRef | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Reset for tests: drops any registration without touching React state. */
export function resetAssistantItem(): void {
  registration = null;
  emit();
}
