import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useActionToast } from '../../shared/ui/useActionToast';
import { ProposalCard } from './ProposalCard';
import { useAssistantStream } from './useAssistantStream';
import type {
  AssistantItemRefValue,
  AssistantPanelProps,
  AssistantThread,
  ProposalValue,
} from './types';

/**
 * The one shared `AssistantPanel` (REQ-ai-support-001, 002, 003, 008).
 *
 * Mounted once by the root layout; an item's `AskAssistantButton` opens it with that item selected
 * and an optional request prefilled. It always renders the server's state: every mutation either
 * replaces a card with the server's response or re-reads `getThread` after an error
 * (REQ-ai-support-001 M4, M5). Controls disable while any mutation is pending.
 */

const STORAGE_KEY = 'assistant-mode';
type Mode = 'propose' | 'yolo';

/** The shared open/selection state, so any item's ask-button opens the single panel. */
interface AssistantUiState {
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

export function openAssistant(
  selection: AssistantItemRefValue,
  request = '',
  threadId: string | null = null,
): void {
  setUiState({ open: true, selection, request, threadId });
}

export function closeAssistant(): void {
  setUiState({ open: false });
}

export function useAssistantUi(): AssistantUiState {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((value) => value + 1);
    uiListeners.add(listener);
    return () => {
      uiListeners.delete(listener);
    };
  }, []);
  return uiState;
}

function readStoredMode(): Mode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'yolo' ? 'yolo' : 'propose';
  } catch {
    return 'propose';
  }
}

function writeStoredMode(mode: Mode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // A blocked storage never crashes the panel; the mode simply is not remembered.
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return 'Unexpected error';
}

/**
 * A `NOT_FOUND` on the thread read means the shared thread does not exist yet: the panel mounts on
 * its fixed thread id before the owner's first message creates it (REQ-ai-support-001 M1). That is
 * an empty thread, not a failure, so it renders the idle panel instead of an error banner — and the
 * first `sendMessage` creates the thread (REQ-ai-support-002 M1).
 */
function isMissingThreadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, status } = error as { code?: unknown; status?: unknown };
  return code === 'NOT_FOUND' || status === 404;
}

/** The empty thread the panel renders before the shared thread exists on the server. */
function emptyThread(threadId: string, selection: AssistantItemRefValue | null): AssistantThread {
  return {
    id: threadId,
    selection,
    activeTurn: null,
    messages: [],
    proposals: [],
  };
}

export function AssistantPanel({
  api,
  threadId,
  open,
  onOpenChange,
  selection,
  initialRequest,
  reconnectDelayMs,
}: AssistantPanelProps) {
  const ui = useAssistantUi();
  const isOpen = open ?? ui.open;
  const effectiveSelection = selection ?? ui.selection;
  const requestPrefill = initialRequest ?? ui.request;
  const queryClient = useQueryClient();

  const invalidateAssistantQueries = useCallback(() => {
    // The item pages' `Proposed change` badges read the server's open proposals, so every mutation
    // that can open, close or change a proposal refreshes them (REQ-ai-support-001 M3).
    void queryClient.invalidateQueries({ queryKey: ['assistant'] });
    // A YOLO turn and an Apply write through the item's own domain service, so the page the owner
    // is looking at must re-read what that service changed: otherwise the channel form would still
    // show the pre-assistant value and the card would claim a write the page contradicts
    // (REQ-ai-support-007 M1, REQ-ai-support-006 M1).
    for (const root of ['channels', 'series', 'playbook', 'episodes']) {
      void queryClient.invalidateQueries({ queryKey: [root] });
    }
  }, [queryClient]);

  const { runWithToast } = useActionToast();

  const [mode, setMode] = useState<Mode>(() => readStoredMode());
  const [composer, setComposer] = useState(requestPrefill);
  const [thread, setThread] = useState<AssistantThread | null>(null);
  const [pending, setPending] = useState(false);
  // Only a first-load failure is rendered inline; mutation failures are toasted and re-read.
  const [loadError, setLoadError] = useState<string | null>(null);
  const composingRef = useRef(false);
  // A `Proposed change` badge reopens the panel on that proposal's own thread (M3).
  const threadIdInUse = ui.threadId ?? threadId;

  // Prefill the composer when an ask-button hands over a request.
  useEffect(() => {
    if (requestPrefill.length > 0) setComposer(requestPrefill);
  }, [requestPrefill]);

  const refreshThread = useCallback(async () => {
    let next: AssistantThread;
    try {
      next = await api.getThread({ threadId: threadIdInUse });
    } catch (readError) {
      if (!isMissingThreadError(readError)) throw readError;
      next = emptyThread(threadIdInUse, effectiveSelection ?? null);
    }
    setThread(next);
    return next;
  }, [api, threadIdInUse, effectiveSelection]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const next = await api.getThread({ threadId: threadIdInUse });
        if (!cancelled) {
          setThread(next);
          setLoadError(null);
        }
      } catch (readError) {
        if (cancelled) return;
        // A thread the owner has not written to yet is empty, not broken (see above).
        if (isMissingThreadError(readError)) {
          setThread(emptyThread(threadIdInUse, effectiveSelection ?? null));
          setLoadError(null);
        } else {
          setLoadError(errorMessage(readError));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, threadIdInUse, isOpen, effectiveSelection]);

  const activeRunId = thread?.activeTurn?.runId ?? null;
  const stream = useAssistantStream(api, isOpen ? activeRunId : null, { reconnectDelayMs });

  // A turn's tool writes commit while the stream is live, so the thread the panel holds on
  // `sendMessage` still has no card for it. The stream's terminal event is the signal that the
  // turn's writes are committed: re-read then, so the panel renders the server's proposal card and
  // the turn's real status instead of an empty `running` card (REQ-ai-support-002 M1,
  // REQ-ai-support-008 M2). `terminalRunId` keeps this to one re-read per run.
  const terminalRunId = stream.terminal ? activeRunId : null;
  const refreshedRunRef = useRef<string | null>(null);
  useEffect(() => {
    if (terminalRunId === null || !isOpen) return;
    if (refreshedRunRef.current === terminalRunId) return;
    refreshedRunRef.current = terminalRunId;
    void refreshThread().catch(() => {});
    invalidateAssistantQueries();
  }, [terminalRunId, isOpen, refreshThread, invalidateAssistantQueries]);

  const proposals: ProposalValue[] = thread?.proposals ?? [];

  const replaceProposal = useCallback((updated: ProposalValue) => {
    setThread((current) => {
      if (!current) return current;
      return {
        ...current,
        proposals: current.proposals.map((proposal) =>
          proposal.id === updated.id ? updated : proposal,
        ),
      };
    });
  }, []);

  const selectMode = (next: Mode) => {
    if (pending) return;
    setMode(next);
    writeStoredMode(next);
  };

  const submit = async () => {
    const message = composer.trim();
    if (message.length === 0 || pending) return;
    setPending(true);
    composingRef.current = true;
    try {
      await runWithToast(
        () =>
          api.sendMessage({
            threadId: threadIdInUse,
            message,
            mode,
            ...(effectiveSelection ? { selection: effectiveSelection } : {}),
          }),
        { pending: 'Sending…', success: 'Sent' },
        {
          onError: async (sendError) => {
            // Re-read server state so a committed `failed` turn is shown, never stale optimism.
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return errorMessage(sendError);
          },
        },
      );
      setComposer('');
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // `runWithToast` already showed the error toast and re-read the server's `failed` turn;
      // swallowing here keeps the rejection from surfacing as an unhandled promise.
    } finally {
      composingRef.current = false;
      setPending(false);
    }
  };

  const apply = async (proposalId: string) => {
    if (pending) return;
    setPending(true);
    try {
      const { proposal } = await runWithToast(
        () => api.applyProposal({ proposalId }),
        // The card itself renders each row's exact outcome, so the toast never repeats it. A `stale`
        // outcome means every action was refused and nothing was written (REQ-ai-support-006 M2), so
        // the toast must not claim the change finished — that would be optimistic state the server
        // contradicts (REQ-ai-support-008 N1).
        {
          pending: 'Applying…',
          success: (result) =>
            result.proposal.status === 'stale' ? 'Apply failed' : 'Apply finished',
        },
        {
          onError: async (_applyError) => {
            // Re-read so the card shows the server's refusal instead of an optimistic state.
            // The card (not the toast) carries the reason, so the text is never duplicated.
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return 'Apply failed';
          },
        },
      );
      replaceProposal(proposal);
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // Toasted and re-read above; the card renders the server's refusal.
    } finally {
      setPending(false);
    }
  };

  const discard = async (proposalId: string) => {
    if (pending) return;
    setPending(true);
    try {
      const { proposal } = await runWithToast(
        () => api.discardProposal({ proposalId }),
        { pending: 'Discarding…', success: 'Discarded' },
        {
          onError: async (discardError) => {
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return errorMessage(discardError);
          },
        },
      );
      replaceProposal(proposal);
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // Toasted and re-read above; the card renders the server's status.
    } finally {
      setPending(false);
    }
  };

  const undo = async (actionId: string) => {
    if (pending) return;
    setPending(true);
    try {
      const { proposal } = await runWithToast(
        () => api.undoAction({ actionId }),
        // The row's own status becomes `Undone`; the toast never duplicates that text.
        { pending: 'Undoing…', success: 'Undo finished' },
        {
          onError: async (undoError) => {
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return `Undo failed: ${errorMessage(undoError)}`;
          },
        },
      );
      replaceProposal(proposal);
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // Toasted and re-read above; the card renders the server's status.
    } finally {
      setPending(false);
    }
  };

  const cancel = async () => {
    const turnId = thread?.activeTurn?.id;
    if (!turnId || pending) return;
    setPending(true);
    try {
      await runWithToast(() => api.cancelTurn({ turnId }), {
        pending: 'Cancelling…',
        success: 'Cancelled',
      });
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // Toasted above; the panel re-read the thread so the turn's real status shows.
    } finally {
      setPending(false);
    }
  };

  const assistantMessages = useMemo(
    () => (thread?.messages ?? []).filter((message) => message.role === 'assistant'),
    [thread],
  );

  if (!isOpen) return null;

  const streaming = thread?.activeTurn?.status === 'queued' || thread?.activeTurn?.status === 'running';
  const liveReply = stream.replyText;

  return (
    <aside className="assistant-panel" aria-label="Assistant">
      <header className="assistant-panel__header">
        <h2 className="assistant-panel__title">Assistant</h2>
        <div className="assistant-panel__modes" role="group" aria-label="Assistant mode">
          <button
            type="button"
            className="assistant-panel__mode"
            aria-pressed={mode === 'propose'}
            disabled={pending || streaming}
            onClick={() => selectMode('propose')}
          >
            Propose
          </button>
          <button
            type="button"
            className="assistant-panel__mode"
            aria-pressed={mode === 'yolo'}
            disabled={pending || streaming}
            onClick={() => selectMode('yolo')}
          >
            YOLO
          </button>
        </div>
        <button
          type="button"
          className="assistant-panel__close"
          aria-label="Close assistant"
          onClick={() => {
            closeAssistant();
            onOpenChange?.(false);
          }}
        >
          ×
        </button>
      </header>

      {effectiveSelection && (
        <div className="assistant-panel__selection">
          <span className="assistant-panel__selection-kind">{effectiveSelection.kind}</span>
          <span className="assistant-panel__selection-title">{effectiveSelection.title}</span>
        </div>
      )}

      <div className="assistant-panel__thread">
        {(thread?.messages ?? []).map((message) => (
          <article
            key={message.id}
            className={`assistant-panel__message assistant-panel__message--${message.role}`}
          >
            <p className="assistant-panel__message-content">{message.content}</p>
            {message.understoodRequest && (
              <div className="assistant-panel__understood">
                <span className="assistant-panel__understood-label">
                  What it understood it was asked
                </span>
                <p className="assistant-panel__understood-summary">
                  {message.understoodRequest.summary}
                </p>
              </div>
            )}
          </article>
        ))}

        {liveReply.length > 0 && (
          <article className="assistant-panel__message assistant-panel__message--assistant assistant-panel__message--live">
            <p className="assistant-panel__message-content">{liveReply}</p>
          </article>
        )}

        {streaming && (
          <div className="assistant-panel__streaming" aria-live="polite">
            <span className="assistant-panel__turn-status">running</span>
            <button
              type="button"
              className="assistant-panel__cancel"
              disabled={pending}
              onClick={() => void cancel()}
            >
              Cancel
            </button>
          </div>
        )}

        {thread?.activeTurn && thread.activeTurn.status === 'failed' && (
          <div className="assistant-panel__failed" role="status">
            <span className="assistant-panel__turn-status">failed</span>
            {thread.activeTurn.failedError && (
              <span className="assistant-panel__failed-error">{thread.activeTurn.failedError}</span>
            )}
          </div>
        )}

      </div>

      {proposals.length > 0 && (
        <div className="assistant-panel__proposals">
          {proposals.map((proposal) => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              disabled={pending}
              onApply={(id) => void apply(id)}
              onDiscard={(id) => void discard(id)}
              onUndo={(id) => void undo(id)}
            />
          ))}
        </div>
      )}

      {loadError !== null && (
        <div className="assistant-panel__error" role="alert">
          <span className="assistant-panel__error-text">{loadError}</span>
        </div>
      )}

      <footer className="assistant-panel__composer">
        <textarea
          className="assistant-panel__input"
          aria-label="Message to the assistant"
          value={composer}
          disabled={pending}
          onChange={(event) => setComposer(event.target.value)}
        />
        <button
          type="button"
          className="assistant-panel__send"
          disabled={pending || streaming}
          onClick={() => void submit()}
        >
          Send
        </button>
      </footer>

      {assistantMessages.length === 0 && liveReply.length === 0 && null}
    </aside>
  );
}
