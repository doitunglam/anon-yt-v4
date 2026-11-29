import type {
  ChannelActivitySummary,
  ChannelDetail,
  ChannelSummary,
  CreateChannelInput,
  DeleteChannelInput,
  FieldValuesMap,
  FieldValuesOutput,
  GetChannelInput,
  GetFieldValuesInput,
  ListPresetsOutput,
  OkOutput,
  OutputPlan,
  OutputType,
  SetFieldDefinitionsInput,
  SetFieldValuesInput,
  SetStepReviewInput,
  UpdateChannelInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import {
  ChannelNotFoundError,
  ChannelRequestConflictError,
  CreateRequestTakenError,
  InvalidChannelInputError,
  InvalidFieldDefinitionError,
  validateLeanDescription,
  type Channel,
} from '../domain/channel.js';
import { mergeFieldDefinitions, mergeFieldValues } from '../domain/custom-fields.js';
import {
  assertOutputTypesMatchSteps,
  deriveReviewMap,
  validateOutputPlan,
} from '../domain/output-kinds.js';
import type { ChannelRepository, Clock, EntityIdGenerator } from '../domain/ports.js';
import { listPresetsMetadata, presetPlanForNiche } from '../domain/presets.js';

export interface ChannelsServiceDeps {
  channelRepository: ChannelRepository;
  idGenerator: EntityIdGenerator;
  clock: Clock;
}

const IDLE_ACTIVITY: ChannelActivitySummary = {
  producing: false,
  waitingCount: 0,
  activeItemsCount: 0,
};

function toDetail(channel: Channel, channelFieldValues: FieldValuesMap): ChannelDetail {
  const planValidation = validateOutputPlan(channel.outputPlan, channel.fieldDefinitions);
  const reviewMap = deriveReviewMap(channel.outputPlan);

  return {
    id: channel.id,
    name: channel.name,
    niche: channel.niche,
    description: channel.description,
    language: channel.language,
    outputPlan: channel.outputPlan,
    planValidation,
    reviewMap,
    fieldDefinitions: channel.fieldDefinitions,
    channelFieldValues,
    activity: { ...IDLE_ACTIVITY },
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  };
}

function toSummary(channel: Channel): ChannelSummary {
  const planValidation = validateOutputPlan(channel.outputPlan, channel.fieldDefinitions);
  const reviewMap = deriveReviewMap(channel.outputPlan);
  const ownerGateCount = channel.outputPlan.types.filter((t) => t.approver === 'owner').length;
  const fieldCount = channel.fieldDefinitions.filter((d) => !d.removed).length;

  return {
    id: channel.id,
    name: channel.name,
    niche: channel.niche,
    description: channel.description,
    language: channel.language,
    outputCount: channel.outputPlan.types.length,
    planValid: planValidation.valid,
    planRefusal: planValidation.refusal,
    ownerGateCount,
    fullVibe: reviewMap.fullVibe,
    fieldCount,
    activity: { ...IDLE_ACTIVITY },
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  };
}

export class ChannelsService {
  constructor(private readonly deps: ChannelsServiceDeps) {}

  async listChannels(): Promise<ChannelSummary[]> {
    const channels = await this.deps.channelRepository.listAll();
    return channels.map(toSummary);
  }

  listPresets(): ListPresetsOutput {
    return listPresetsMetadata();
  }

  async createChannel(input: CreateChannelInput): Promise<ChannelDetail> {
    const name = input.name.trim();
    if (name.length === 0) {
      throw new InvalidChannelInputError('Channel name is required');
    }

    const description = validateLeanDescription(input.description ?? '');
    const language = (input.language ?? 'English').trim() || 'English';
    const now = this.deps.clock.now();
    const channelId = this.deps.idGenerator.nextId();
    const outputPlan = presetPlanForNiche(input.niche, () => this.deps.idGenerator.nextId());

    // The create payload stored with createRequestId; never changed by later writes (REQ-channel-021 M2).
    const createPayload: CreateChannelInput | undefined = input.requestId
      ? { name, niche: input.niche, description, language }
      : undefined;

    const channel: Channel = {
      id: channelId,
      name,
      niche: input.niche,
      description,
      language,
      outputPlan,
      fieldDefinitions: [],
      ...(input.requestId ? { createRequestId: input.requestId } : {}),
      ...(createPayload ? { createPayload } : {}),
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.deps.channelRepository.create(channel);
    } catch (error) {
      if (!(error instanceof CreateRequestTakenError)) throw error;
      // Same create request (design.md → Definitions): same payload → the first channel.
      // Compare against the stored createPayload, not the channel's current fields.
      const existing = error.existing;
      // A repeat is compared with the stored _create payload_, never with the channel's current
      // fields (REQ-channel-021 M2, S7, S8). Migration 0003 backfills older rows.
      const storedPayload = existing.createPayload;
      const samePayload =
        storedPayload !== undefined &&
        storedPayload.name === name &&
        storedPayload.niche === input.niche &&
        storedPayload.description === description &&
        storedPayload.language === language;
      if (!samePayload) throw new ChannelRequestConflictError(error.requestId);
      return this.detailOf(existing);
    }
    return toDetail(channel, {});
  }

  async getChannel(input: GetChannelInput): Promise<ChannelDetail> {
    return this.detailOf(await this.requireChannel(input.channelId));
  }

  async updateChannel(input: UpdateChannelInput): Promise<ChannelDetail> {
    const name = input.name?.trim();
    if (name !== undefined && name.length === 0) {
      throw new InvalidChannelInputError('Channel name is required');
    }
    const description =
      input.description !== undefined ? validateLeanDescription(input.description) : undefined;
    const language = input.language?.trim();
    if (language !== undefined && language.length === 0) {
      throw new InvalidChannelInputError('Channel language is required');
    }

    // Only the metadata fields given are written; the others keep their committed value.
    const current = await this.deps.channelRepository.findById(input.channelId);
    if (!current) throw new ChannelNotFoundError(input.channelId);

    const next: Channel = {
      ...current,
      name: name ?? current.name,
      description: description ?? current.description,
      language: language ?? current.language,
      updatedAt: this.deps.clock.now(),
    };
    await this.deps.channelRepository.update(next, current);
    // Re-read to return the actual committed state (other concurrent writes may have updated other fields).
    return this.getChannel({ channelId: input.channelId });
  }

  async deleteChannel(input: DeleteChannelInput): Promise<OkOutput> {
    const deleted = await this.deps.channelRepository.delete(input.channelId);
    if (!deleted) {
      throw new ChannelNotFoundError(input.channelId);
    }
    return { ok: true };
  }

  async updateOutputPlan(input: UpdateOutputPlanInput): Promise<ChannelDetail> {
    if (!input.basePlan) {
      throw new InvalidChannelInputError('basePlan is required');
    }
    assertOutputTypesMatchSteps(input.types);

    const types: OutputType[] = input.types.map((t) => ({
      id: t.id ?? this.deps.idGenerator.nextId(),
      name: t.name.trim(),
      kind: t.kind,
      step: t.step,
      brief: t.brief,
      checklist: [...t.checklist],
      partChecklist: [...t.partChecklist],
      approver: t.approver,
      settings: { ...t.settings },
    }));
    const now = this.deps.clock.now();

    // The salvage mode defaults to the stored one; the plan write itself is compare-and-set,
    // replaces the plan exactly and prunes `givenTo` inside its own transaction
    // (REQ-channel-020 M4, REQ-channel-022).
    const current = await this.deps.channelRepository.findById(input.channelId);
    if (!current) throw new ChannelNotFoundError(input.channelId);

    const nextPlan: OutputPlan = {
      types,
      salvage: input.salvage ?? current.outputPlan.salvage,
    };
    await this.deps.channelRepository.updateOutputPlan(
      input.channelId,
      nextPlan,
      input.basePlan,
      now,
    );
    return this.getChannel({ channelId: input.channelId });
  }

  async setStepReview(input: SetStepReviewInput): Promise<ChannelDetail> {
    await this.deps.channelRepository.setStepReview(
      input.channelId,
      input.step,
      input.mode,
      this.deps.clock.now(),
    );
    return this.getChannel({ channelId: input.channelId });
  }

  async setFieldDefinitions(input: SetFieldDefinitionsInput): Promise<ChannelDetail> {
    if (!input.baseDefinitions) {
      throw new InvalidFieldDefinitionError('baseDefinitions is required');
    }
    const now = this.deps.clock.now();

    const current = await this.deps.channelRepository.findById(input.channelId);
    if (!current) throw new ChannelNotFoundError(input.channelId);

    const validOutputTypeIds = new Set(current.outputPlan.types.map((t) => t.id));
    const merged = mergeFieldDefinitions(
      current.fieldDefinitions,
      input.level,
      input.definitions,
      validOutputTypeIds,
    );

    // Extract only the target level definitions for the repository method
    const nextDefinitions = merged.filter((d) => d.level === input.level);

    await this.deps.channelRepository.updateFieldDefinitions(
      input.channelId,
      input.level,
      nextDefinitions,
      input.baseDefinitions,
      now,
    );
    return this.getChannel({ channelId: input.channelId });
  }

  async getFieldValues(input: GetFieldValuesInput): Promise<FieldValuesOutput> {
    await this.requireChannel(input.channelId);
    const values = await this.deps.channelRepository.getFieldValues(
      input.channelId,
      input.level,
      input.entityId,
    );
    return {
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values,
    };
  }

  async setFieldValues(input: SetFieldValuesInput): Promise<FieldValuesOutput> {
    const channel = await this.requireChannel(input.channelId);
    // Validates the patch's keys and value kinds; the merge itself happens under the repository's
    // row lock and answers the stored map after the write (REQ-channel-011 M1, M5).
    mergeFieldValues(channel.fieldDefinitions, input.level, {}, input.values);

    const stored = await this.deps.channelRepository.setFieldValues(
      input.channelId,
      input.level,
      input.entityId,
      input.values,
      this.deps.clock.now(),
      this.deps.idGenerator.nextId(),
    );

    return {
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values: stored,
    };
  }

  private async detailOf(channel: Channel): Promise<ChannelDetail> {
    const channelFieldValues = await this.deps.channelRepository.getFieldValues(
      channel.id,
      'channel',
      channel.id,
    );
    return toDetail(channel, channelFieldValues);
  }

  private async requireChannel(channelId: string): Promise<Channel> {
    const channel = await this.deps.channelRepository.findById(channelId);
    if (!channel) {
      throw new ChannelNotFoundError(channelId);
    }
    return channel;
  }
}
