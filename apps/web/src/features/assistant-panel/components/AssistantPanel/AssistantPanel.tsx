import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Textarea,
  Title,
  Transition,
} from '@mantine/core';
import {
  BookOpenIcon,
  FilmSlateIcon,
  ListBulletsIcon,
  VideoCameraIcon,
  XIcon,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../../../shared/api';
import {
  CategoryText,
  drawerMotion,
  IconAction,
  TID,
  ToastSlot,
  UI,
  useActionToast,
} from '../../../../shared/ui';
import { useAssistantStream } from '../../hooks/useAssistantStream';
import { closeAssistant, useAssistantUi } from '../../model/assistantUiStore';
import { ITEM_KIND_LABELS, TURN_STATUS_LABELS } from '../../model/labels';
import type {
  AssistantItemRefValue,
  AssistantPanelProps,
  AssistantThread,
  ProposalValue,
} from '../../model/types';
import { ProposalCard } from '../ProposalCard';
import classes from './AssistantPanel.module.css';

/**
 * The one shared `AssistantPanel` (REQ-ai-support-001, 002, 003, 008).
 *
 * Mounted once by the root layout and opened from the app header on every page. It is a layer over
 * the page, never a column in it: opening it moves nothing underneath (`RULE-assistant-layer`). It is
 * not modal, so the owner keeps working on the page beside it; `Escape` inside it closes it and focus
 * returns to the control that opened it. It always renders the server's state: every mutation either
 * replaces a card with the server's response or re-reads `getThread` after an error
 * (REQ-ai-support-001 M4, M5). Controls disable while any mutation is pending.
 */

const STORAGE_KEY = 'assistant-mode';
type Mode = 'propose' | 'yolo';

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

function selectionIcon(kind: AssistantItemRefValue['kind']): PhosphorIcon {
  switch (kind) {
    case 'channel':
      return FilmSlateIcon;
    case 'series':
      return ListBulletsIcon;
    case 'move':
      return BookOpenIcon;
    case 'episode':
      return VideoCameraIcon;
  }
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
  fieldLabels,
  reconnectDelayMs,
}: AssistantPanelProps) {
  const ui = useAssistantUi();
  const isOpen = open ?? ui.open;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const openEpoch = useRef({ open: isOpen, value: 0 });
  if (openEpoch.current.open !== isOpen) {
    openEpoch.current = { open: isOpen, value: openEpoch.current.value + 1 };
  }
  const effectiveSelection = selection === undefined ? ui.selection : selection;
  const requestPrefill = initialRequest ?? ui.request;
  const queryClient = useQueryClient();
  const { orpc } = useApi();

  const invalidateAssistantQueries = useCallback(() => {
    if (!isOpenRef.current) return;
    // The item pages' `Proposed change` badges read the server's open proposals, so every mutation
    // that can open, close or change a proposal refreshes them (REQ-ai-support-001 M3).
    // A YOLO turn and an Apply write through the item's own domain service, so the page the owner
    // is looking at must re-read what that service changed (REQ-ai-support-007 M1, 006 M1).
    for (const router of [
      orpc.assistant,
      orpc.channels,
      orpc.series,
      orpc.playbook,
      orpc.episodes,
      orpc.production,
    ]) {
      if (router?.key) {
        void queryClient.invalidateQueries({ queryKey: router.key() });
      }
    }
  }, [orpc, queryClient]);

  const { runWithToast, toastReason } = useActionToast();

  const [mode, setMode] = useState<Mode>(() => readStoredMode());
  const [composer, setComposer] = useState(requestPrefill);
  const [thread, setThread] = useState<AssistantThread | null>(null);
  const [pending, setPending] = useState(false);
  // Only a first-load failure is rendered inline; mutation failures are toasted and re-read.
  const [loadError, setLoadError] = useState<string | null>(null);
  const composingRef = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const setComposerNode = useCallback((node: HTMLTextAreaElement | null) => {
    composerRef.current = node;
    if (node && isOpenRef.current && document.activeElement !== node) {
      openerRef.current = document.activeElement as HTMLElement | null;
      node.focus({ preventScroll: true });
    }
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  // A `Proposed change` badge reopens the panel on that proposal's own thread (M3).
  const threadIdInUse = ui.threadId ?? threadId;

  // Prefill the composer when an ask-button hands over a request.
  useEffect(() => {
    if (requestPrefill.length > 0) setComposer(requestPrefill);
  }, [requestPrefill]);

  // The layer takes focus when it opens and hands it back when it closes.
  useEffect(() => {
    if (!isOpen) return undefined;
    if (document.activeElement !== composerRef.current) {
      openerRef.current = document.activeElement as HTMLElement | null;
      composerRef.current?.focus({ preventScroll: true });
    }
    return () => {
      const active = document.activeElement;
      if (active === null || active === document.body || active === composerRef.current) {
        openerRef.current?.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  const refreshThread = useCallback(async () => {
    if (!isOpenRef.current) return null;
    const epoch = openEpoch.current.value;
    let next: AssistantThread;
    try {
      next = await api.getThread({ threadId: threadIdInUse });
    } catch (readError) {
      if (!isMissingThreadError(readError)) throw readError;
      next = emptyThread(threadIdInUse, effectiveSelection ?? null);
    }
    if (!isOpenRef.current || epoch !== openEpoch.current.value) return null;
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

  // The stream's terminal event is the signal that tool writes committed on the server:
  // re-read once per run so the panel shows the server's proposal card and real turn status.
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
        { pending: 'Sending…', success: 'Sent', errorPrefix: 'Could not send message' },
        {
          onError: async (sendError) => {
            // Re-read server state so a committed `failed` turn is shown, never stale optimism.
            // When the re-read carries the persisted `failedError` for the transcript banner,
            // dismiss the pending toast so the same error is not shown twice (RULE-explain).
            try {
              const next = await refreshThread();
              invalidateAssistantQueries();
              if (next?.activeTurn?.status === 'failed' && next.activeTurn.failedError) {
                return null;
              }
            } catch {
              // Re-read failed; fall through to show the send error in the toast.
            }
            return `Could not send message: ${toastReason(sendError)}`;
          },
        },
      );
      setComposer('');
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // `runWithToast` already showed the error toast and re-read the server's `failed` turn.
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
        {
          pending: 'Applying…',
          success: 'Apply finished',
          errorPrefix: 'Could not apply proposal',
        },
        {
          resultError: (result) => {
            if (result.proposal.status !== 'stale') return null;
            const reason = result.proposal.actions
              .find((action) => action.status === 'refused' && action.reason?.trim())
              ?.reason?.trim();
            return reason ? `Could not apply proposal: ${reason}` : 'Could not apply proposal';
          },
          onError: async (applyError) => {
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return `Could not apply proposal: ${toastReason(applyError)}`;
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
        {
          pending: 'Discarding…',
          success: 'Discarded',
          errorPrefix: 'Could not discard proposal',
        },
        {
          onError: async (discardError) => {
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return `Could not discard proposal: ${toastReason(discardError)}`;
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
        {
          pending: 'Undoing…',
          success: 'Undo finished',
          errorPrefix: 'Could not undo change',
        },
        {
          onError: async (undoError) => {
            await refreshThread().catch(() => {});
            invalidateAssistantQueries();
            return `Could not undo change: ${toastReason(undoError)}`;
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
        errorPrefix: 'Could not cancel turn',
      });
      await refreshThread().catch(() => {});
      invalidateAssistantQueries();
    } catch {
      // Toasted above; the panel re-read the thread so the turn's real status shows.
    } finally {
      setPending(false);
    }
  };

  // The newest message sits at the end of the conversation, so that is where it opens and follows.
  const messageCount = thread?.messages.length ?? 0;
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [isOpen, messageCount, stream.replyText]);

  const close = () => {
    closeAssistant();
    onOpenChange?.(false);
  };

  const activeTurn = thread?.activeTurn ?? null;
  const streaming = activeTurn?.status === 'queued' || activeTurn?.status === 'running';
  const liveReply = stream.replyText;

  return (
    <Transition mounted={isOpen} {...drawerMotion.right}>
      {(transitionStyles) => (
        <Paper
          styles={{ root: transitionStyles }}
          inert={!isOpen}
          aria-hidden={!isOpen || undefined}
          component="aside"
          aria-label={UI.assistantPanel.name}
          radius={0}
          shadow="md"
          className={classes.panel}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            event.stopPropagation();
            close();
          }}
        >
          <Stack component="header" gap="sm" className={classes.head}>
            <Group justify="space-between" align="center" gap="sm" wrap="wrap" miw={0}>
              <Title order={2}>{UI.assistantPanel.name}</Title>
              <Group gap="sm" align="center" wrap="wrap" miw={0}>
                <Box role={UI.assistantModeGroup.role} aria-label={UI.assistantModeGroup.name}>
                  <Button.Group>
                    <Button
                      variant={mode === 'propose' ? 'filled' : 'default'}
                      mih={{ base: 44, sm: 'auto' }}
                      className={classes.modeButton}
                      aria-pressed={mode === 'propose'}
                      disabled={pending || streaming}
                      onClick={() => selectMode('propose')}
                    >
                      {UI.assistantProposeMode.name}
                    </Button>
                    <Button
                      variant={mode === 'yolo' ? 'filled' : 'default'}
                      mih={{ base: 44, sm: 'auto' }}
                      className={classes.modeButton}
                      aria-pressed={mode === 'yolo'}
                      disabled={pending || streaming}
                      onClick={() => selectMode('yolo')}
                    >
                      {UI.assistantYoloMode.name}
                    </Button>
                  </Button.Group>
                </Box>
                <IconAction label={UI.assistantCloseButton.name} onClick={close}>
                  <XIcon size={18} aria-hidden="true" />
                </IconAction>
              </Group>
            </Group>
            {effectiveSelection && (
              <Group
                gap="xs"
                align="center"
                wrap="wrap"
                miw={0}
                data-testid={TID.assistantSelection}
              >
                <CategoryText icon={selectionIcon(effectiveSelection.kind)}>
                  {ITEM_KIND_LABELS[effectiveSelection.kind]}
                </CategoryText>
                <Text size="sm" fw={500} className={classes.wrapAnywhere}>
                  {effectiveSelection.title}
                </Text>
              </Group>
            )}
          </Stack>

          <Box className={classes.toasts}>
            <ToastSlot />
          </Box>

          <Stack
            ref={scrollRef}
            gap="md"
            className={classes.conversation}
            role="group"
            aria-label="Conversation"
            tabIndex={0}
          >
            <Stack gap="sm" data-testid={TID.assistantThread}>
              {(thread?.messages ?? []).map((message) => {
                const isOwner = message.role === 'owner';
                return (
                  <Paper
                    key={message.id}
                    component="article"
                    aria-label={isOwner ? 'You' : 'Assistant'}
                    withBorder={false}
                    shadow="none"
                    radius={isOwner ? 'sm' : 0}
                    px={isOwner ? 'sm' : 0}
                    py="xs"
                    bg={isOwner ? 'var(--mantine-color-cobalt-light)' : 'transparent'}
                    c="var(--mantine-color-text)"
                    className={isOwner ? classes.ownerMessage : classes.assistantMessage}
                    data-testid={TID.assistantMessage}
                    data-role={message.role}
                  >
                    <Stack gap="xs">
                      <Text size="sm" className={classes.wrapAnywhere}>
                        {message.content}
                      </Text>
                      {message.understoodRequest && (
                        <Stack gap={4} data-testid={TID.assistantUnderstood}>
                          <Text size="xs" c="dimmed" fw={500}>
                            What it understood it was asked
                          </Text>
                          <Text
                            size="sm"
                            className={classes.wrapAnywhere}
                            data-testid={TID.assistantUnderstoodSummary}
                          >
                            {message.understoodRequest.summary}
                          </Text>
                        </Stack>
                      )}
                    </Stack>
                  </Paper>
                );
              })}

              {liveReply.length > 0 && (
                <Paper
                  component="article"
                  aria-label="Assistant"
                  withBorder={false}
                  shadow="none"
                  radius={0}
                  px={0}
                  py="xs"
                  bg="transparent"
                  c="var(--mantine-color-text)"
                  className={classes.assistantMessage}
                  data-testid={TID.assistantLiveReply}
                >
                  <Text size="sm" className={classes.wrapAnywhere}>
                    {liveReply}
                  </Text>
                </Paper>
              )}

              {streaming && activeTurn && (
                <Group
                  gap="sm"
                  justify="space-between"
                  align="center"
                  aria-live="polite"
                  data-testid={TID.assistantStreaming}
                >
                  <Group gap="xs" align="center">
                    <Loader size="xs" />
                    <Text size="xs" fw={600}>
                      {TURN_STATUS_LABELS[activeTurn.status]}
                    </Text>
                  </Group>
                  <Button
                    variant="subtle"
                    mih={{ base: 44, sm: 'auto' }}
                    disabled={pending}
                    onClick={() => void cancel()}
                  >
                    {UI.assistantCancelButton.name}
                  </Button>
                </Group>
              )}

              {activeTurn && activeTurn.status === 'failed' && (
                <Alert
                  color="red"
                  variant="light"
                  role="region"
                  aria-label="Failed assistant turn"
                  data-testid={TID.assistantFailedBanner}
                >
                  <Stack gap={4}>
                    <Text size="xs" fw={600}>
                      {TURN_STATUS_LABELS[activeTurn.status]}
                    </Text>
                    {activeTurn.failedError && (
                      <Text size="sm" data-testid={TID.assistantFailedError}>
                        {activeTurn.failedError}
                      </Text>
                    )}
                  </Stack>
                </Alert>
              )}
            </Stack>

            {proposals.length > 0 && (
              <Stack gap="sm">
                {proposals.map((proposal) => (
                  <ProposalCard
                    key={proposal.id}
                    proposal={proposal}
                    disabled={pending}
                    fieldLabels={fieldLabels}
                    onApply={(id) => void apply(id)}
                    onDiscard={(id) => void discard(id)}
                    onUndo={(id) => void undo(id)}
                  />
                ))}
              </Stack>
            )}

            {loadError !== null && (
              <Alert color="red" variant="light" role="alert" data-testid={TID.assistantLoadError}>
                <Text size="sm">{loadError}</Text>
              </Alert>
            )}
          </Stack>

          <Stack component="footer" gap="xs" className={classes.foot}>
            <Textarea
              ref={setComposerNode}
              aria-label={UI.assistantComposer.name}
              autosize
              minRows={2}
              maxRows={5}
              value={composer}
              disabled={pending}
              onChange={(event) => setComposer(event.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button
                variant="filled"
                mih={{ base: 44, sm: 'auto' }}
                disabled={pending || streaming}
                onClick={() => void submit()}
              >
                {UI.assistantSendButton.name}
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}
    </Transition>
  );
}
