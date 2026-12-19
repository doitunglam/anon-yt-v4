import { z } from 'zod';
import {
  AssistantModeSchema,
  AssistantTurnStatusSchema,
  UnderstoodRequestSchema,
} from './assistant-schemas.js';

/**
 * The one assistant tool-execution procedure (design.md → `apps/worker` → `OrpcAssistantToolPort`).
 *
 * The worker owns a turn's model loop but never writes a domain row: every catalogue tool the model
 * asks for is executed inside `apps/api`, so Propose holds and YOLO executions travel the same
 * `ActionCatalogueService` → application-service path the UI uses (REQ-ai-support-004 M2, N1). Owner
 * and assistant therefore share one write path, and every domain guard applies to both.
 */

/**
 * One tool call, carrying its turn's request context. The context travels per call, exactly as
 * `AssistantToolContext` is declared, so two concurrent turns can never share `mode`, `proposalId`,
 * or `understoodRequest` (REQ-ai-support-004 M3, N2).
 */
export const RunAssistantToolInputSchema = z.object({
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  mode: AssistantModeSchema,
  proposalId: z.string().min(1).nullable().optional(),
  understoodRequest: UnderstoodRequestSchema,
  /** A catalogue id from `ACTION_CATALOGUE`, never an arbitrary tool name. */
  actionId: z.string().min(1),
  input: z.record(z.string(), z.unknown()).default({}),
});

/**
 * The catalogue's answer: `result` is the application service's value, or the `held` action Propose
 * recorded. `turnStatus` is read back so the caller can prove the write happened inside its own
 * `running` turn and nowhere else.
 */
export const RunAssistantToolOutputSchema = z.object({
  ok: z.literal(true),
  actionId: z.string().min(1),
  turnId: z.string().min(1),
  turnStatus: AssistantTurnStatusSchema,
  result: z.unknown(),
});

export type RunAssistantToolInput = z.infer<typeof RunAssistantToolInputSchema>;
export type RunAssistantToolOutput = z.infer<typeof RunAssistantToolOutputSchema>;
