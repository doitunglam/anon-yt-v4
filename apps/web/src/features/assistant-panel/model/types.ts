import type { ComponentType } from 'react';
import type { AgentEvent } from '@aio/contract';
import type { FakeAssistantServer } from '../../../test/fake-assistant-server';

/** The subset of the oRPC assistant client the panel uses; the fake server implements it too. */
export interface AssistantApi {
  getThread(input: { threadId: string }): Promise<AssistantThread>;
  sendMessage(input: {
    threadId: string;
    message: string;
    mode: 'propose' | 'yolo';
    selection?: AssistantItemRefValue;
  }): Promise<{ turnId: string; runId: string; proposalId: string | null }>;
  cancelTurn(input: { turnId: string }): Promise<{ ok: true }>;
  steerTurn?(input: { turnId: string; message: string }): Promise<{ ok: true; queued: true }>;
  applyProposal(input: { proposalId: string }): Promise<{ proposal: ProposalValue }>;
  discardProposal(input: { proposalId: string }): Promise<{ proposal: ProposalValue }>;
  undoAction(input: {
    actionId: string;
  }): Promise<{ action: ProposalActionValue; proposal: ProposalValue }>;
  stream(
    input: { runId: string; afterSeq?: number },
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<AgentEvent>>;
}

export interface AssistantItemRefValue {
  kind: 'channel' | 'series' | 'move' | 'episode';
  id: string;
  title: string;
}

export interface UnderstoodRequestValue {
  summary: string;
  intent: string;
  mode: 'propose' | 'yolo';
  targetItem?: AssistantItemRefValue;
}

export interface ProposalActionValue {
  id: string;
  proposalId: string;
  order: number;
  actionId: string;
  label: string;
  kind: 'quick-write' | 'workflow';
  item: AssistantItemRefValue;
  diff: Array<{ field: string; before: unknown; after: unknown }>;
  status: 'held' | 'applied' | 'running' | 'undone' | 'refused' | 'skipped' | 'discarded';
  runId: string | null;
  reason: string | null;
}

export interface ProposalValue {
  id: string;
  threadId: string;
  turnId: string;
  mode: 'propose' | 'yolo';
  status: 'open' | 'applied' | 'partially_applied' | 'stale' | 'discarded';
  understoodRequest: UnderstoodRequestValue;
  actions: ProposalActionValue[];
}

export interface AssistantTurnValue {
  id: string;
  runId: string;
  mode: 'propose' | 'yolo';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  understoodRequest: UnderstoodRequestValue | null;
  failedError?: string | null;
}

export interface AssistantThread {
  id: string;
  selection: AssistantItemRefValue | null;
  activeTurn: AssistantTurnValue | null;
  messages: Array<{
    id: string;
    role: 'owner' | 'assistant';
    content: string;
    understoodRequest: UnderstoodRequestValue | null;
  }>;
  proposals: ProposalValue[];
}

export interface AssistantPanelProps {
  api: AssistantApi;
  threadId: string;
  /** Mount open (an item's Ask assistant button sets this). */
  open?: boolean;
  /** Called when the panel opens/closes, so a host can mount it once. */
  onOpenChange?: (open: boolean) => void;
  /** The active item the panel is scoped to. */
  selection?: AssistantItemRefValue | null;
  /** A request prefilled into the composer. */
  initialRequest?: string;
  /** Owner-defined custom attribute labels (`key -> label`) for diff rows. */
  fieldLabels?: Record<string, string>;
  /** Reconnect backoff (tests shorten it). */
  reconnectDelayMs?: number;
}

export type AssistantComponent = ComponentType<Record<string, unknown>>;

export type { FakeAssistantServer };
