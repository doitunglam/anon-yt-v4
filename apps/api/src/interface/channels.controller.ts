import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { ChannelsService } from '../application/channels.service.js';
import { rethrowAsOrpcError } from './errors.js';
import { CHANNELS_SERVICE } from './tokens.js';

@Controller()
export class ChannelsController {
  constructor(@Inject(CHANNELS_SERVICE) private readonly channelsService: ChannelsService) {}

  @Implement(contract.channels.list)
  list() {
    return implement(contract.channels.list).handler(async () => {
      try {
        return await this.channelsService.listChannels();
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.listPresets)
  listPresets() {
    return implement(contract.channels.listPresets).handler(async () => {
      try {
        return this.channelsService.listPresets();
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.create)
  create() {
    return implement(contract.channels.create).handler(async ({ input }) => {
      try {
        return await this.channelsService.createChannel(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.get)
  get() {
    return implement(contract.channels.get).handler(async ({ input }) => {
      try {
        return await this.channelsService.getChannel(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.update)
  update() {
    return implement(contract.channels.update).handler(async ({ input }) => {
      try {
        return await this.channelsService.updateChannel(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.delete)
  delete() {
    return implement(contract.channels.delete).handler(async ({ input }) => {
      try {
        return await this.channelsService.deleteChannel(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.updateOutputPlan)
  updateOutputPlan() {
    return implement(contract.channels.updateOutputPlan).handler(async ({ input }) => {
      try {
        return await this.channelsService.updateOutputPlan(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.setStepReview)
  setStepReview() {
    return implement(contract.channels.setStepReview).handler(async ({ input }) => {
      try {
        return await this.channelsService.setStepReview(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.setFieldDefinitions)
  setFieldDefinitions() {
    return implement(contract.channels.setFieldDefinitions).handler(async ({ input }) => {
      try {
        return await this.channelsService.setFieldDefinitions(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.getFieldValues)
  getFieldValues() {
    return implement(contract.channels.getFieldValues).handler(async ({ input }) => {
      try {
        return await this.channelsService.getFieldValues(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.channels.setFieldValues)
  setFieldValues() {
    return implement(contract.channels.setFieldValues).handler(async ({ input }) => {
      try {
        return await this.channelsService.setFieldValues(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }
}
