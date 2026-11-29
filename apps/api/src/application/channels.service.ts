import type {
  ChannelDetail,
  ChannelSummary,
  CreateChannelInput,
  DeleteChannelInput,
  FieldValuesOutput,
  GetChannelInput,
  GetFieldValuesInput,
  ListPresetsOutput,
  OkOutput,
  SetFieldDefinitionsInput,
  SetFieldValuesInput,
  SetStepReviewInput,
  UpdateChannelInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import type { ChannelRepository, Clock, EntityIdGenerator } from '../domain/ports.js';

export interface ChannelsServiceDeps {
  channelRepository: ChannelRepository;
  idGenerator: EntityIdGenerator;
  clock: Clock;
}

export class ChannelsService {
  constructor(private readonly deps: ChannelsServiceDeps) {
    void this.deps;
  }

  async listChannels(): Promise<ChannelSummary[]> {
    throw new Error('NotImplemented');
  }

  listPresets(): ListPresetsOutput {
    throw new Error('NotImplemented');
  }

  async createChannel(_input: CreateChannelInput): Promise<ChannelDetail> {
    throw new Error('NotImplemented');
  }

  async getChannel(_input: GetChannelInput): Promise<ChannelDetail> {
    throw new Error('NotImplemented');
  }

  async updateChannel(_input: UpdateChannelInput): Promise<ChannelDetail> {
    throw new Error('NotImplemented');
  }

  async deleteChannel(_input: DeleteChannelInput): Promise<OkOutput> {
    throw new Error('NotImplemented');
  }

  async updateOutputPlan(_input: UpdateOutputPlanInput): Promise<ChannelDetail> {
    throw new Error('NotImplemented');
  }

  async setStepReview(_input: SetStepReviewInput): Promise<ChannelDetail> {
    throw new Error('NotImplemented');
  }

  async setFieldDefinitions(_input: SetFieldDefinitionsInput): Promise<ChannelDetail> {
    throw new Error('NotImplemented');
  }

  async getFieldValues(_input: GetFieldValuesInput): Promise<FieldValuesOutput> {
    throw new Error('NotImplemented');
  }

  async setFieldValues(_input: SetFieldValuesInput): Promise<FieldValuesOutput> {
    throw new Error('NotImplemented');
  }
}
