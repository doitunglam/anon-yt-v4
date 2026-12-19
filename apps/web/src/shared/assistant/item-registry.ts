import { useEffect, useSyncExternalStore } from 'react';
import type { AssistantItemSelection } from './types';

/**
 * The item the page under the router is showing, shared with the assistant surface.
 *
 * Item pages are features and the assistant is another feature, so they never import each other
 * (`AGENTS.md` → Layer Rules: `routes` → `features` → `shared`). A page publishes `{ kind, id, title,
 * request }` into this store; the root layout — the one place allowed to import a feature — composes
 * the `Ask Assistant` button, the `Proposed change` badge, and the one shared panel from it
 * (REQ-ai-support-001 M1, M3).
 *
 * A store rather than a context keeps a page that unmounts during navigation from clearing an item
 * that the page taking its place has already claimed: every registration carries its own token and
 * only removes itself.
 */

interface Registration {
  token: symbol;
  item: AssistantItemSelection;
}

let registration: Registration | null = null;
let currentItem: AssistantItemSelection | null = null;
const listeners = new Set<() => void>();

function snapshot(): AssistantItemSelection | null {
  return currentItem;
}

function sameFieldLabels(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => a[key] === b[key]);
}

function same(a: AssistantItemSelection | null, b: AssistantItemSelection | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.kind === b.kind &&
    a.id === b.id &&
    a.title === b.title &&
    a.request === b.request &&
    sameFieldLabels(a.fieldLabels, b.fieldLabels)
  );
}

function emit(): void {
  const next = registration?.item ?? null;
  if (!same(next, currentItem)) currentItem = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Publishes the item one page shows; the returned function clears it only if it is still ours. */
export function registerAssistantItem(item: AssistantItemSelection): () => void {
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
export function getAssistantItem(): AssistantItemSelection | null {
  return snapshot();
}

/**
 * A page's hook: publishes its item for as long as it is mounted. The dependencies are the item's
 * own fields, so a refetched detail with the same identity never re-registers and never flickers.
 */
export function useAssistantItem(item: AssistantItemSelection | null): void {
  const kind = item?.kind;
  const id = item?.id;
  const title = item?.title;
  const request = item?.request;
  const fieldLabelsKey = item?.fieldLabels
    ? JSON.stringify(Object.entries(item.fieldLabels).sort(([a], [b]) => a.localeCompare(b)))
    : '';
  useEffect(() => {
    if (kind === undefined || id === undefined || title === undefined || request === undefined) {
      return;
    }
    const fieldLabels = fieldLabelsKey
      ? (Object.fromEntries(JSON.parse(fieldLabelsKey) as Array<[string, string]>) as Record<
          string,
          string
        >)
      : undefined;
    return registerAssistantItem(
      fieldLabels ? { kind, id, title, request, fieldLabels } : { kind, id, title, request },
    );
  }, [kind, id, title, request, fieldLabelsKey]);
}

/** The currently published item as reactive state, for the root layout. */
export function useCurrentAssistantItem(): AssistantItemSelection | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Reset for tests: drops any registration without touching React state. */
export function resetAssistantItem(): void {
  registration = null;
  emit();
}
