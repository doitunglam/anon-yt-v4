import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { PlaybookService } from '../application/playbook.service.js';
import { rethrowAsOrpcError } from './errors.js';
import { PLAYBOOK_SERVICE } from './tokens.js';

@Controller()
export class PlaybookController {
  constructor(@Inject(PLAYBOOK_SERVICE) private readonly playbookService: PlaybookService) {}

  @Implement(contract.playbook.listMoves)
  listMoves() {
    return implement(contract.playbook.listMoves).handler(async () => {
      try {
        return await this.playbookService.listMoves();
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.createMove)
  createMove() {
    return implement(contract.playbook.createMove).handler(async ({ input }) => {
      try {
        return await this.playbookService.createMove(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.getMove)
  getMove() {
    return implement(contract.playbook.getMove).handler(async ({ input }) => {
      try {
        return await this.playbookService.getMove(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.resolveSceneNeed)
  resolveSceneNeed() {
    return implement(contract.playbook.resolveSceneNeed).handler(async ({ input }) => {
      try {
        return await this.playbookService.resolveSceneNeed(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.buildVersion)
  buildVersion() {
    return implement(contract.playbook.buildVersion).handler(async ({ input }) => {
      try {
        return await this.playbookService.buildVersion(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.approveVersion)
  approveVersion() {
    return implement(contract.playbook.approveVersion).handler(async ({ input }) => {
      try {
        return await this.playbookService.approveVersion(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.rejectVersion)
  rejectVersion() {
    return implement(contract.playbook.rejectVersion).handler(async ({ input }) => {
      try {
        return await this.playbookService.rejectVersion(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.reviseMove)
  reviseMove() {
    return implement(contract.playbook.reviseMove).handler(async ({ input }) => {
      try {
        return await this.playbookService.reviseMove(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.retryMoveBuild)
  retryMoveBuild() {
    return implement(contract.playbook.retryMoveBuild).handler(async ({ input }) => {
      try {
        return await this.playbookService.retryMoveBuild(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.moveEvents)
  moveEvents() {
    const playbookService = this.playbookService;
    return implement(contract.playbook.moveEvents).handler(async function* ({ input, signal }) {
      try {
        for await (const event of playbookService.streamMoveEvents(input, signal)) {
          yield event;
        }
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.createMoveUse)
  createMoveUse() {
    return implement(contract.playbook.createMoveUse).handler(async ({ input }) => {
      try {
        return await this.playbookService.createMoveUse(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.playbook.listMoveUses)
  listMoveUses() {
    return implement(contract.playbook.listMoveUses).handler(async ({ input }) => {
      try {
        return await this.playbookService.listMoveUses(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }
}
