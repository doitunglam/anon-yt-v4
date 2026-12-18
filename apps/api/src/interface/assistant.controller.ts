import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { AssistantService } from '../application/assistant.service.js';
import { mapDomainErrorsMiddleware } from './errors.js';
import { ASSISTANT_SERVICE } from './tokens.js';

const assistant = implement(contract.assistant).use(mapDomainErrorsMiddleware);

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
    return assistant.getThread.handler(({ input }) => this.assistantService.getThread(input));
  }

  @Implement(contract.assistant.sendMessage)
  sendMessage() {
    return assistant.sendMessage.handler(({ input }) => this.assistantService.sendMessage(input));
  }

  @Implement(contract.assistant.cancelTurn)
  cancelTurn() {
    return assistant.cancelTurn.handler(({ input }) => this.assistantService.cancelTurn(input));
  }

  @Implement(contract.assistant.steerTurn)
  steerTurn() {
    return assistant.steerTurn.handler(({ input }) => this.assistantService.steerTurn(input));
  }

  @Implement(contract.assistant.listProposals)
  listProposals() {
    return assistant.listProposals.handler(({ input }) =>
      this.assistantService.listProposals(input),
    );
  }

  @Implement(contract.assistant.listOpenProposals)
  listOpenProposals() {
    return assistant.listOpenProposals.handler(({ input }) =>
      this.assistantService.listOpenProposals(input),
    );
  }

  @Implement(contract.assistant.applyProposal)
  applyProposal() {
    return assistant.applyProposal.handler(({ input }) =>
      this.assistantService.applyProposal(input),
    );
  }

  @Implement(contract.assistant.discardProposal)
  discardProposal() {
    return assistant.discardProposal.handler(({ input }) =>
      this.assistantService.discardProposal(input),
    );
  }

  @Implement(contract.assistant.undoAction)
  undoAction() {
    return assistant.undoAction.handler(({ input }) => this.assistantService.undoAction(input));
  }

  @Implement(contract.assistant.stream)
  stream() {
    const assistantService = this.assistantService;
    return assistant.stream.handler(async function* ({ input, signal }) {
      return yield* assistantService.streamRunEvents(input, signal);
    });
  }

  @Implement(contract.assistant.listActions)
  listActions() {
    return assistant.listActions.handler(() => ({ actions: this.assistantService.listActions() }));
  }
}
