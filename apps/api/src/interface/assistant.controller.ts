import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { AssistantService } from '../application/assistant.service.js';
import { rethrowAsOrpcError } from './errors.js';
import { ASSISTANT_SERVICE } from './tokens.js';

/**
 * The AI Support controller: HTTP procedures plus the single oRPC WebSocket `assistant.stream`
 * (design.md → `apps/api` interface). There is no Socket.IO and no `@WebSocketGateway`; live
 * events use the same oRPC stack as every other procedure (REQ-ai-support-002 N1).
 */
@Controller()
export class AssistantController {
  constructor(@Inject(ASSISTANT_SERVICE) private readonly assistantService: AssistantService) {}

  @Implement(contract.assistant.getThread)
  getThread() {
    return implement(contract.assistant.getThread).handler(async ({ input }) => {
      try {
        return await this.assistantService.getThread(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.sendMessage)
  sendMessage() {
    return implement(contract.assistant.sendMessage).handler(async ({ input }) => {
      try {
        return await this.assistantService.sendMessage(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.cancelTurn)
  cancelTurn() {
    return implement(contract.assistant.cancelTurn).handler(async ({ input }) => {
      try {
        return await this.assistantService.cancelTurn(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.steerTurn)
  steerTurn() {
    return implement(contract.assistant.steerTurn).handler(async ({ input }) => {
      try {
        return await this.assistantService.steerTurn(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.listProposals)
  listProposals() {
    return implement(contract.assistant.listProposals).handler(async ({ input }) => {
      try {
        return await this.assistantService.listProposals(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.listOpenProposals)
  listOpenProposals() {
    return implement(contract.assistant.listOpenProposals).handler(async ({ input }) => {
      try {
        return await this.assistantService.listOpenProposals(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.applyProposal)
  applyProposal() {
    return implement(contract.assistant.applyProposal).handler(async ({ input }) => {
      try {
        return await this.assistantService.applyProposal(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.discardProposal)
  discardProposal() {
    return implement(contract.assistant.discardProposal).handler(async ({ input }) => {
      try {
        return await this.assistantService.discardProposal(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.undoAction)
  undoAction() {
    return implement(contract.assistant.undoAction).handler(async ({ input }) => {
      try {
        return await this.assistantService.undoAction(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.stream)
  stream() {
    const assistantService = this.assistantService;
    return implement(contract.assistant.stream).handler(async function* ({ input, signal }) {
      try {
        return yield* assistantService.streamRunEvents(input, signal);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.assistant.listActions)
  listActions() {
    return implement(contract.assistant.listActions).handler(async () => {
      try {
        return { actions: this.assistantService.listActions() };
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }
}
