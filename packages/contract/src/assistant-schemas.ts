import { z } from 'zod';

/**
 * AI Support contract schemas (Stage 5, design.md → Contract). Every schema here is data only:
 * threads, turns, messages, proposals, proposal actions, work context, and call manifests.
 */

export const ASSISTANT_MODES = ['propose', 'yolo'] as const;
export const AssistantModeSchema = z.enum(ASSISTANT_MODES);

export const ASSISTANT_ITEM_KINDS = ['channel', 'series', 'move', 'episode'] as const;
export const AssistantItemKindSchema = z.enum(ASSISTANT_ITEM_KINDS);

export const AssistantItemRefSchema = z.object({
  kind: AssistantItemKindSchema,
  id: z.string().min(1),
  title: z.string().min(1),
});

export const UnderstoodRequestSchema = z.object({
  summary: z.string().min(1),
  intent: z.string().min(1),
  mode: AssistantModeSchema,
  targetItem: AssistantItemRefSchema.optional(),
});

export const ASSISTANT_TURN_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const;
export const AssistantTurnStatusSchema = z.enum(ASSISTANT_TURN_STATUSES);

export const PROPOSAL_STATUSES = [
  'open',
  'applied',
  'partially_applied',
  'stale',
  'discarded',
] as const;
export const ProposalStatusSchema = z.enum(PROPOSAL_STATUSES);

export const PROPOSAL_ACTION_STATUSES = [
  'held',
  'applied',
  'running',
  'undone',
  'refused',
  'skipped',
  'discarded',
] as const;
export const ProposalActionStatusSchema = z.enum(PROPOSAL_ACTION_STATUSES);

export const PROPOSAL_ACTION_KINDS = ['quick-write', 'workflow'] as const;
export const ProposalActionKindSchema = z.enum(PROPOSAL_ACTION_KINDS);

export const ActionDiffRowSchema = z.object({
  field: z.string(),
  before: z.unknown(),
  after: z.unknown(),
});

export const ProposalActionSchema = z.object({
  id: z.string().min(1),
  proposalId: z.string().min(1),
  order: z.number().int().positive(),
  actionId: z.string().min(1),
  label: z.string().min(1),
  kind: ProposalActionKindSchema,
  item: AssistantItemRefSchema,
  input: z.record(z.string(), z.unknown()).default({}),
  baseSnapshot: z.record(z.string(), z.unknown()).nullable().default(null),
  beforeSnapshot: z.record(z.string(), z.unknown()).nullable().default(null),
  afterSnapshot: z.record(z.string(), z.unknown()).nullable().default(null),
  diff: z.array(ActionDiffRowSchema).default([]),
  status: ProposalActionStatusSchema,
  runId: z.string().min(1).nullable().default(null),
  reason: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ProposalSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  mode: AssistantModeSchema,
  status: ProposalStatusSchema,
  understoodRequest: UnderstoodRequestSchema,
  actions: z.array(ProposalActionSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const OpenProposalSummarySchema = z.object({
  proposalId: z.string().min(1),
  threadId: z.string().min(1),
  item: AssistantItemRefSchema,
  labels: z.array(z.string()),
  actionCount: z.number().int().nonnegative(),
  understoodRequest: UnderstoodRequestSchema,
});

export const AssistantMessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  role: z.enum(['owner', 'assistant']),
  content: z.string(),
  understoodRequest: UnderstoodRequestSchema.nullable().default(null),
  createdAt: z.string(),
});

export const AssistantTurnSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  runId: z.string().min(1),
  mode: AssistantModeSchema,
  status: AssistantTurnStatusSchema,
  userMessage: z.string(),
  understoodRequest: UnderstoodRequestSchema.nullable().default(null),
  replyText: z.string().nullable().default(null),
  proposalId: z.string().min(1).nullable().default(null),
  failedError: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const AssistantThreadDetailSchema = z.object({
  id: z.string().min(1),
  selection: AssistantItemRefSchema.nullable().default(null),
  activeTurn: AssistantTurnSchema.nullable().default(null),
  turns: z.array(AssistantTurnSchema),
  messages: z.array(AssistantMessageSchema),
  proposals: z.array(ProposalSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const CatalogueActionDescriptorSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  domain: z.enum(['channel', 'series', 'playbook', 'video']),
  kind: ProposalActionKindSchema,
  targetOf: z.string().min(1),
  inputSchema: z.unknown(),
});

// --- Procedure inputs / outputs -------------------------------------------

export const GetAssistantThreadInputSchema = z.object({
  threadId: z.string().min(1),
});

export const SendAssistantMessageInputSchema = z.object({
  threadId: z.string().min(1),
  message: z.string().trim().min(1),
  mode: AssistantModeSchema,
  selection: AssistantItemRefSchema.optional(),
  requestId: z.string().min(1).optional(),
});

export const SendAssistantMessageOutputSchema = z.object({
  turnId: z.string().min(1),
  runId: z.string().min(1),
  proposalId: z.string().min(1).nullable(),
  turn: AssistantTurnSchema,
});

export const CancelAssistantTurnInputSchema = z.object({
  turnId: z.string().min(1),
});

export const CancelAssistantTurnOutputSchema = z.object({
  ok: z.literal(true),
  turn: AssistantTurnSchema,
});

export const SteerAssistantTurnInputSchema = z.object({
  turnId: z.string().min(1),
  message: z.string().trim().min(1),
});

export const SteerAssistantTurnOutputSchema = z.object({
  ok: z.literal(true),
  queued: z.literal(true),
});

export const AssistantStreamInputSchema = z.object({
  runId: z.string().min(1),
  afterSeq: z.number().int().nonnegative().optional(),
});

export const ListAssistantProposalsInputSchema = z.object({
  threadId: z.string().min(1),
});

export const ListAssistantProposalsOutputSchema = z.object({
  proposals: z.array(ProposalSchema),
});

export const ListOpenProposalsInputSchema = z.object({
  itemKind: AssistantItemKindSchema.optional(),
  itemId: z.string().min(1).optional(),
  channelId: z.string().min(1).optional(),
});

export const ListOpenProposalsOutputSchema = z.object({
  proposals: z.array(OpenProposalSummarySchema),
});

export const ApplyProposalInputSchema = z.object({
  proposalId: z.string().min(1),
});

export const ApplyProposalOutputSchema = z.object({
  proposal: ProposalSchema,
});

export const DiscardProposalInputSchema = z.object({
  proposalId: z.string().min(1),
});

export const DiscardProposalOutputSchema = z.object({
  proposal: ProposalSchema,
});

export const UndoActionInputSchema = z.object({
  actionId: z.string().min(1),
});

export const UndoActionOutputSchema = z.object({
  action: ProposalActionSchema,
  proposal: ProposalSchema,
});

export const ListCatalogueActionsOutputSchema = z.object({
  actions: z.array(CatalogueActionDescriptorSchema),
});

// --- Work context / call manifest -----------------------------------------

export const WorkContextEntrySchema = z.object({
  stage: z.string().min(1),
  agentRole: z.string().min(1),
  summary: z.string(),
  rationale: z.string(),
  outputRevision: z.string().min(1),
  createdAt: z.string(),
});

export const WorkContextSchema = z.object({
  id: z.string().min(1),
  itemKind: AssistantItemKindSchema,
  itemId: z.string().min(1),
  outputRevision: z.string().min(1),
  entries: z.array(WorkContextEntrySchema),
  updatedAt: z.string(),
});

export const CallManifestSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  role: z.string().min(1),
  contractVersion: z.string().min(1),
  blocks: z.array(z.string()),
  systemChars: z.number().int().nonnegative(),
  userChars: z.number().int().nonnegative(),
  stepsUsed: z.number().int().nonnegative(),
  createdAt: z.string(),
});

export type AssistantMode = z.infer<typeof AssistantModeSchema>;
export type AssistantItemKind = z.infer<typeof AssistantItemKindSchema>;
export type AssistantItemRef = z.infer<typeof AssistantItemRefSchema>;
export type UnderstoodRequest = z.infer<typeof UnderstoodRequestSchema>;
export type AssistantTurnStatus = z.infer<typeof AssistantTurnStatusSchema>;
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;
export type ProposalActionStatus = z.infer<typeof ProposalActionStatusSchema>;
export type ProposalActionKind = z.infer<typeof ProposalActionKindSchema>;
export type ActionDiffRow = z.infer<typeof ActionDiffRowSchema>;
export type ProposalAction = z.infer<typeof ProposalActionSchema>;
export type Proposal = z.infer<typeof ProposalSchema>;
export type OpenProposalSummary = z.infer<typeof OpenProposalSummarySchema>;
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;
export type AssistantTurn = z.infer<typeof AssistantTurnSchema>;
export type AssistantThreadDetail = z.infer<typeof AssistantThreadDetailSchema>;
export type CatalogueActionDescriptor = z.infer<typeof CatalogueActionDescriptorSchema>;
export type WorkContext = z.infer<typeof WorkContextSchema>;
export type WorkContextEntry = z.infer<typeof WorkContextEntrySchema>;
export type CallManifest = z.infer<typeof CallManifestSchema>;
export type SendAssistantMessageOutput = z.infer<typeof SendAssistantMessageOutputSchema>;
