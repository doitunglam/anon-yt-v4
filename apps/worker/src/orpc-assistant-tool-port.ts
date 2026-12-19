import type { AppContract, UnderstoodRequest } from '@aio/contract';
import { contract } from '@aio/contract';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

export type AssistantApiClient = ContractRouterClient<AppContract>;

/** One tool call the model asked for: a catalogue id plus its input. */
export interface AssistantToolCall {
  id: string;
  input: Record<string, unknown>;
}

/** The per-turn request context every assistant tool is scoped to (REQ-ai-support-004 M3). */
export interface AssistantToolTurnContext {
  threadId: string;
  turnId: string;
  mode: 'propose' | 'yolo';
  proposalId: string | null;
  understoodRequest: UnderstoodRequest;
}

/** Executes one catalogue tool for one turn; the graph sees only this function. */
export type AssistantToolExecutor = (call: AssistantToolCall) => Promise<unknown>;

/**
 * The worker's assistant tool port against the API's own contract (design.md → `apps/worker` →
 * `OrpcAssistantToolPort`; the same "go through the API's typed client" decision as
 * `orpc-playbook-port.ts`).
 *
 * The worker runs a turn's model loop, but it never executes a catalogue action itself: it calls
 * `assistant.runTool`, which executes the entry inside `apps/api` through `ActionCatalogueService`
 * and the target domain's application service. Propose holds and YOLO writes therefore take the
 * owner's own path, and the worker can neither bypass a guard nor open a second write path
 * (REQ-ai-support-004 M2, N1).
 *
 * One `forTurn(ctx)` closure per turn carries the turn's request context, so two concurrent turns
 * can never share `mode`, `proposalId`, or `understoodRequest` (REQ-ai-support-004 M3, N2).
 */
export class OrpcAssistantToolPort {
  constructor(private readonly client: AssistantApiClient) {}

  /** Binds one turn's context to the graph's `executeTool(call)` signature. */
  forTurn(context: AssistantToolTurnContext): AssistantToolExecutor {
    return async (call) =>
      (
        await this.client.assistant.runTool({
          threadId: context.threadId,
          turnId: context.turnId,
          mode: context.mode,
          proposalId: context.proposalId,
          understoodRequest: context.understoodRequest,
          actionId: call.id,
          input: call.input,
        })
      ).result;
  }
}

/** The typed oRPC client the worker uses against `API_URL` (design.md decision 7). */
export function createAssistantApiClient(apiUrl: string): AssistantApiClient {
  const link = new OpenAPILink(contract, { url: apiUrl });
  return createORPCClient<AssistantApiClient>(link);
}

/** The worker's assistant tool port for `API_URL`. */
export function createOrpcAssistantToolPort(apiUrl: string): OrpcAssistantToolPort {
  return new OrpcAssistantToolPort(createAssistantApiClient(apiUrl));
}
