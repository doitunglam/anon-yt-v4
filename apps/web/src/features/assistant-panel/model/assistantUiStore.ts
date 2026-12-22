import { useSyncExternalStore } from 'react';
import type { AssistantItemRefValue } from './types';

export const ASSISTANT_MODE_STORAGE_KEY = 'assistant-mode';
export type AssistantModeValue = 'propose' | 'yolo';

/** The shared open/selection state, so any item's ask-button opens the single panel. */
export interface AssistantUiState {
  open: boolean;
  selection: AssistantItemRefValue | null;
  request: string;
  threadId: string | null;
}

let uiState: AssistantUiState = { open: false, selection: null, request: '', threadId: null };
const uiListeners = new Set<() => void>();

function setUiState(patch: Partial<AssistantUiState>): void {
  uiState = { ...uiState, ...patch };
  for (const listener of uiListeners) listener();
}

function subscribeUi(listener: () => void): () => void {
  uiListeners.add(listener);
  return () => {
    uiListeners.delete(listener);
  };
}

function getUiSnapshot(): AssistantUiState {
  return uiState;
}

export function openAssistant(
  selection: AssistantItemRefValue | null,
  request = '',
  threadId: string | null = null,
): void {
  setUiState({ open: true, selection, request, threadId });
}

/** Points the open assistant at the item the owner navigated to; the typed request is kept. */
export function selectAssistantItem(selection: AssistantItemRefValue): void {
  if (uiState.selection?.kind === selection.kind && uiState.selection.id === selection.id) return;
  setUiState({ selection });
}

export function closeAssistant(): void {
  setUiState({ open: false });
}

export function useAssistantUi(): AssistantUiState {
  return useSyncExternalStore(subscribeUi, getUiSnapshot, getUiSnapshot);
}

export function readStoredMode(): AssistantModeValue {
  try {
    const stored = localStorage.getItem(ASSISTANT_MODE_STORAGE_KEY);
    return stored === 'yolo' ? 'yolo' : 'propose';
  } catch {
    return 'propose';
  }
}

export function writeStoredMode(mode: AssistantModeValue): void {
  try {
    localStorage.setItem(ASSISTANT_MODE_STORAGE_KEY, mode);
  } catch {
    // A blocked storage never crashes the panel; the mode simply is not remembered.
  }
}
