import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { ChannelsService } from '../application/channels.service.js';
import { mapDomainErrorsMiddleware } from './errors.js';
import { CHANNELS_SERVICE } from './tokens.js';

const channels = implement(contract.channels).use(mapDomainErrorsMiddleware);

@Controller()
export class ChannelsController {
  constructor(@Inject(CHANNELS_SERVICE) private readonly channelsService: ChannelsService) {}

  @Implement(contract.channels.list)
  list() {
    return channels.list.handler(() => this.channelsService.listChannels());
  }

  @Implement(contract.channels.listPresets)
  listPresets() {
    return channels.listPresets.handler(() => this.channelsService.listPresets());
  }

  @Implement(contract.channels.create)
  create() {
    return channels.create.handler(({ input }) => this.channelsService.createChannel(input));
  }

  @Implement(contract.channels.get)
  get() {
    return channels.get.handler(({ input }) => this.channelsService.getChannel(input));
  }

  @Implement(contract.channels.update)
  update() {
    return channels.update.handler(({ input }) => this.channelsService.updateChannel(input));
  }

  @Implement(contract.channels.delete)
  delete() {
    return channels.delete.handler(({ input }) => this.channelsService.deleteChannel(input));
  }

  @Implement(contract.channels.updateOutputPlan)
  updateOutputPlan() {
    return channels.updateOutputPlan.handler(({ input }) =>
      this.channelsService.updateOutputPlan(input),
    );
  }

  @Implement(contract.channels.setStepReview)
  setStepReview() {
    return channels.setStepReview.handler(({ input }) => this.channelsService.setStepReview(input));
  }

  @Implement(contract.channels.setFieldDefinitions)
  setFieldDefinitions() {
    return channels.setFieldDefinitions.handler(({ input }) =>
      this.channelsService.setFieldDefinitions(input),
    );
  }

  @Implement(contract.channels.getFieldValues)
  getFieldValues() {
    return channels.getFieldValues.handler(({ input }) =>
      this.channelsService.getFieldValues(input),
    );
  }

  @Implement(contract.channels.setFieldValues)
  setFieldValues() {
    return channels.setFieldValues.handler(({ input }) =>
      this.channelsService.setFieldValues(input, { actor: 'owner' }),
    );
  }
}
