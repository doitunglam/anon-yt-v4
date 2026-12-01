import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { AssistantToolRunner } from '../application/assistant-tool.runner.js';
import { rethrowAsOrpcError } from './errors.js';
import { ASSISTANT_TOOL_RUNNER } from './tokens.js';

/**
 * The worker's tool-execution surface (`contract.assistant.runTool`,
 * design.md → `apps/worker` → `OrpcAssistantToolPort`).
 *
 * It is HTTP, not a second WebSocket stack, and it routes into the same `ActionCatalogueService`
 * `AssistantService` uses, so an assistant tool and the owner's own click are the same write path
 * (REQ-ai-support-004 M2, N1). Keeping it in its own controller means the panel's controller is
 * untouched.
 */
@Controller()
export class AssistantToolsController {
  constructor(@Inject(ASSISTANT_TOOL_RUNNER) private readonly toolRunner: AssistantToolRunner) {}

  @Implement(contract.assistant.runTool)
  runTool() {
    return implement(contract.assistant.runTool).handler(async ({ input }) => {
      try {
        return await this.toolRunner.runTool(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }
}
