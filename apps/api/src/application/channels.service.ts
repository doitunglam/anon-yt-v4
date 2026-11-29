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
  FieldDefinitionsChangedError,
  InvalidChannelInputError,
  OutputPlanChangedError,
  validateLeanDescription,
  type Channel,
} from '../domain/channel.js';
import {
  mergeFieldDefinitions,
  mergeFieldValues,
  pruneStaleGivenTo,
} from '../domain/custom-fields.js';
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
      const storedPayload = existing.createPayload;
      if (!storedPayload) {
        // Should not happen for channels with createRequestId, but fallback to field comparison.
        const samePayload =
          existing.name === name &&
          existing.niche === input.niche &&
          existing.description === description &&
          existing.language === language;
        if (!samePayload) throw new ChannelRequestConflictError(error.requestId);
      } else {
        const samePayload =
          storedPayload.name === name &&
          storedPayload.niche === input.niche &&
          storedPayload.description === description &&
          storedPayload.language === language;
        if (!samePayload) throw new ChannelRequestConflictError(error.requestId);
      }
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

  /** Updates metadata fields using the new port method if available, otherwise falls back to legacy. */
  private async updateMetadata(
    channelId: string,
    update: { name?: string; description?: string; language?: string },
  ): Promise<Channel> {
    const current = await this.deps.channelRepository.findById(channelId);
    if (!current) throw new ChannelNotFoundError(channelId);

    const next: Channel = {
      ...current,
      name: update.name ?? current.name,
      description: update.description ?? current.description,
      language: update.language ?? current.language,
      updatedAt: this.deps.clock.now(),
    };
    await this.deps.channelRepository.update(next, current);
    return next;
  }

  async deleteChannel(input: DeleteChannelInput): Promise<OkOutput> {
    const deleted = await this.deps.channelRepository.delete(input.channelId);
    if (!deleted) {
      throw new ChannelNotFoundError(input.channelId);
    }
    return { ok: true };
  }

  async updateOutputPlan(input: UpdateOutputPlanInput): Promise<ChannelDetail> {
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
    const validOutputTypeIds = new Set(types.map((t) => t.id));
    const now = this.deps.clock.now();

    // Load current channel to get basePlan for pruning givenTo
    const current = await this.deps.channelRepository.findById(input.channelId);
    if (!current) throw new ChannelNotFoundError(input.channelId);

    const nextPlan: OutputPlan = {
      types,
      salvage: input.salvage ?? current.outputPlan.salvage,
    };
    const prunedDefinitions = pruneStaleGivenTo(current.fieldDefinitions, validOutputTypeIds);

    const repo = this.deps.channelRepository;
    try {
      if (repo.updateOutputPlan) {
        await repo.updateOutputPlan(input.channelId, nextPlan, input.basePlan, now);
        if (repo.updateFieldDefinitions) {
          await repo.updateFieldDefinitions(input.channelId, 'channel', prunedDefinitions, undefined, now);
        } else {
          // Fallback: use legacy update with pruned definitions
          await this.updateMetadata(input.channelId, {
            name: current.name,
            description: current.description,
            language: current.language,
          });
        }
      } else {
        // Fallback for in-memory mocks: use legacy update
        const next: Channel = {
          ...current,
          outputPlan: nextPlan,
          fieldDefinitions: prunedDefinitions,
          updatedAt: now,
        };
        await repo.update(next, current);
      }
    } catch (error) {
      if (error instanceof OutputPlanChangedError) throw error;
      if (error instanceof ChannelNotFoundError) throw error;
      throw error;
    }
    return this.getChannel({ channelId: input.channelId });
  }

  async setStepReview(input: SetStepReviewInput): Promise<ChannelDetail> {
    const now = this.deps.clock.now();

    const repo = this.deps.channelRepository;
    if (repo.setStepReview) {
      await repo.setStepReview(input.channelId, input.step, input.mode, now);
    } else {
      // Fallback for in-memory mocks: read current, modify, write with CAS
      const current = await this.deps.channelRepository.findById(input.channelId);
      if (!current) throw new ChannelNotFoundError(input.channelId);

      const nextApprover: 'owner' | 'agent' = input.mode === 'owner' ? 'owner' : 'agent';
      const nextTypes = current.outputPlan.types.map((t) =>
        t.step === input.step ? { ...t, approver: nextApprover } : t,
      );
      const nextPlan: OutputPlan = { types: nextTypes, salvage: current.outputPlan.salvage };
      const next: Channel = { ...current, outputPlan: nextPlan, updatedAt: now };
      await repo.update(next, current);
    }
    return this.getChannel({ channelId: input.channelId });
  }

  async setFieldDefinitions(input: SetFieldDefinitionsInput): Promise<ChannelDetail> {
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

    const repo = this.deps.channelRepository;
    try {
      if (repo.updateFieldDefinitions) {
        await repo.updateFieldDefinitions(input.channelId, input.level, nextDefinitions, input.baseDefinitions, now);
      } else {
        // Fallback for in-memory mocks
        const next: Channel = { ...current, fieldDefinitions: merged, updatedAt: now };
        await repo.update(next, current);
      }
    } catch (error) {
      if (error instanceof FieldDefinitionsChangedError) throw error;
      if (error instanceof ChannelNotFoundError) throw error;
      throw error;
    }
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
    const currentValues = await this.deps.channelRepository.getFieldValues(
      input.channelId,
      input.level,
      input.entityId,
    );
    const mergedValues = mergeFieldValues(channel.fieldDefinitions, input.level, currentValues, input.values);

    await this.deps.channelRepository.setFieldValues(
      input.channelId,
      input.level,
      input.entityId,
      mergedValues,
      this.deps.clock.now(),
      this.deps.idGenerator.nextId(),
      currentValues,
    );

    return {
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values: mergedValues,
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
