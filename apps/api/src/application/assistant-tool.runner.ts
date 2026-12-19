import type { AssistantThreadDetail, UnderstoodRequest } from '@aio/contract';
import { AssistantConflictError, AssistantNotFoundError } from '../domain/assistant.js';
import type { ActionCatalogueService } from './action-catalogue.service.js';

/**
 * `AssistantToolRunner` — the worker's only way to touch the action catalogue
 * (design.md → `apps/worker` → `OrpcAssistantToolPort`; REQ-ai-support-004 M2, N1).
 *
 * The worker owns a turn's model loop, but every tool it asks for executes here, inside the API,
 * through the very `ActionCatalogueService` instance `AssistantService` holds. Propose holds its
 * action in the turn's `open` proposal; YOLO executes it through the target domain's application
 * service. Neither path can reach a repository directly, so every base-version check, status guard,
 * row lock and `CONFLICT` rule applies identically to the owner's UI and to the assistant.
 *
 * Three refusals keep a tool from ever writing outside its own turn:
 * - an `actionId` that is not in `ACTION_CATALOGUE` is `NOT_FOUND` (never a free-form write);
 * - a turn that is missing, or not `running` (queued, completed, failed, cancelled), is
 *   `CONFLICT`, so a redelivered or cancelled job writes nothing at all;
 * - a call that claims another mode than the stored turn's is `CONFLICT`, so a `propose` turn can
 *   never be executed as a YOLO write by a mislabelled request.
 *
 * The turn's target item is the thread's selection, which the turn was opened with: the model never
 * invents an id, and a call naming a different item is refused rather than redirected.
 */

/** The input key each catalogue target reads its item id from. */
const TARGET_INPUT_KEYS: Record<string, string> = {
  channel: 'channelId',
  series: 'seriesId',
  move: 'moveId',
  episode: 'episodeId',
};

export interface AssistantToolRunInput {
  threadId: string;
  turnId: string;
  mode: 'propose' | 'yolo';
  proposalId?: string | null;
  understoodRequest: UnderstoodRequest;
  actionId: string;
  input: Record<string, unknown>;
}

export interface AssistantToolRunOutput {
  ok: true;
  actionId: string;
  turnId: string;
  turnStatus: 'running';
  result: unknown;
}

export class AssistantToolRunner {
  constructor(
    private readonly deps: {
      /** The thread read the runner shares with the panel (`AssistantService.getThread`). */
      getThread: (input: { threadId: string }) => Promise<AssistantThreadDetail>;
      actionCatalogue: Pick<ActionCatalogueService, 'buildAssistantTools' | 'listActions'>;
    },
  ) {}

  async runTool(input: AssistantToolRunInput): Promise<AssistantToolRunOutput> {
    // The catalogue is the only registry, so an unknown id is a NOT_FOUND and never a stray write.
    const declared = this.deps.actionCatalogue
      .listActions()
      .find((action) => action.id === input.actionId);
    if (!declared) {
      throw new AssistantNotFoundError(`Catalogue action ${input.actionId} not found`);
    }

    // The turn must be this thread's and mid-flight: the owner's cancel always wins, and a
    // redelivered job for a terminal turn writes nothing (REQ-ai-support-011 M2, REQ-ai-support-013 M2).
    const thread = await this.deps.getThread({ threadId: input.threadId });
    const turn = thread.turns.find((candidate) => candidate.id === input.turnId);
    if (!turn) {
      throw new AssistantNotFoundError(`Turn ${input.turnId} not found`);
    }
    if (turn.status !== 'running') {
      throw new AssistantConflictError(`Turn ${input.turnId} is ${turn.status}, not running`);
    }
    if (turn.mode !== input.mode) {
      throw new AssistantConflictError(
        `Turn ${input.turnId} runs in ${turn.mode} mode, not ${input.mode}`,
      );
    }

    // The tool call targets the item the turn was opened on (the thread's selection).
    const toolInput: Record<string, unknown> = { ...input.input };
    const selection = thread.selection;
    const targetKey = TARGET_INPUT_KEYS[declared.targetOf];
    if (selection && targetKey) {
      if (toolInput[targetKey] === undefined) {
        toolInput[targetKey] = selection.id;
      } else if (toolInput[targetKey] !== selection.id) {
        throw new AssistantConflictError(
          `The assistant turn targets ${selection.id}, not ${String(toolInput[targetKey])}`,
        );
      }
    }

    // One closure per call, exactly as the graph builds one per turn: the virtual overlay a propose
    // turn accumulates lives inside `buildAssistantTools`, so it can never leak between turns.
    const tools = this.deps.actionCatalogue.buildAssistantTools({
      threadId: input.threadId,
      turnId: input.turnId,
      mode: input.mode,
      proposalId: input.proposalId ?? turn.proposalId,
      understoodRequest: input.understoodRequest,
    });
    const tool = tools.find((candidate) => candidate.id === input.actionId);
    if (!tool) {
      throw new AssistantNotFoundError(`The catalogue has no ${input.actionId} tool`);
    }

    const result = await tool.execute(toolInput);
    return {
      ok: true,
      actionId: input.actionId,
      turnId: input.turnId,
      turnStatus: 'running',
      result,
    };
  }
}
