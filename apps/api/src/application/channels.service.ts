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
  OutputType,
  SetFieldDefinitionsInput,
  SetFieldValuesInput,
  SetStepReviewInput,
  UpdateChannelInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import {
  ChannelChangedError,
  ChannelNotFoundError,
  ChannelRequestConflictError,
  CreateRequestTakenError,
  InvalidChannelInputError,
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

/** Compare-and-set attempts before a write gives up with `ChannelChangedError` (CONFLICT). */
const MAX_WRITE_ATTEMPTS = 5;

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

    const channel: Channel = {
      id: channelId,
      name,
      niche: input.niche,
      description,
      language,
      outputPlan,
      fieldDefinitions: [],
      ...(input.requestId ? { createRequestId: input.requestId } : {}),
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.deps.channelRepository.create(channel);
    } catch (error) {
      if (!(error instanceof CreateRequestTakenError)) throw error;
      // Same create request (design.md → Definitions): same payload → the first channel.
      const existing = error.existing;
      const samePayload =
        existing.name === name &&
        existing.niche === input.niche &&
        existing.description === description &&
        existing.language === language;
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
    const updated = await this.writeChannel(input.channelId, (current) => ({
      ...current,
      name: name ?? current.name,
      description: description ?? current.description,
      language: language ?? current.language,
    }));
    return this.detailOf(updated);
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

    // The givenTo pruning applies to the definitions as they are when this write commits.
    const updated = await this.writeChannel(input.channelId, (current) => ({
      ...current,
      outputPlan: { types, salvage: input.salvage ?? current.outputPlan.salvage },
      fieldDefinitions: pruneStaleGivenTo(current.fieldDefinitions, validOutputTypeIds),
    }));
    return this.detailOf(updated);
  }

  async setStepReview(input: SetStepReviewInput): Promise<ChannelDetail> {
    const nextApprover = input.mode === 'owner' ? 'owner' : 'agent';
    const updated = await this.writeChannel(input.channelId, (current) => ({
      ...current,
      outputPlan: {
        ...current.outputPlan,
        types: current.outputPlan.types.map((t) =>
          t.step === input.step ? { ...t, approver: nextApprover } : t,
        ),
      },
    }));
    return this.detailOf(updated);
  }

  async setFieldDefinitions(input: SetFieldDefinitionsInput): Promise<ChannelDetail> {
    const updated = await this.writeChannel(input.channelId, (current) => ({
      ...current,
      fieldDefinitions: mergeFieldDefinitions(
        current.fieldDefinitions,
        input.level,
        input.definitions,
        new Set(current.outputPlan.types.map((t) => t.id)),
      ),
    }));
    return this.detailOf(updated);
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
    const repo = this.deps.channelRepository;
    for (let attempt = 1; ; attempt += 1) {
      const channel = await this.requireChannel(input.channelId);
      const currentValues = await repo.getFieldValues(input.channelId, input.level, input.entityId);
      const mergedValues = mergeFieldValues(
        channel.fieldDefinitions,
        input.level,
        currentValues,
        input.values,
      );
      try {
        await repo.setFieldValues(
          input.channelId,
          input.level,
          input.entityId,
          mergedValues,
          this.deps.clock.now(),
          this.deps.idGenerator.nextId(),
          currentValues,
        );
      } catch (error) {
        if (error instanceof ChannelChangedError && attempt < MAX_WRITE_ATTEMPTS) continue;
        throw error;
      }
      return {
        channelId: input.channelId,
        level: input.level,
        entityId: input.entityId,
        values: mergedValues,
      };
    }
  }

  /**
   * Applies `change` to the committed channel and writes it with compare-and-set. If another
   * write committed in between, re-reads and re-applies `change`, so each write changes only
   * its part and never reverts another's (REQ-channel-016). A channel deleted meanwhile ends
   * in `ChannelNotFoundError` (REQ-channel-017). Validation inside `change` runs on the
   * committed state; a rejected change writes nothing.
   */
  private async writeChannel(
    channelId: string,
    change: (current: Channel) => Channel,
  ): Promise<Channel> {
    for (let attempt = 1; ; attempt += 1) {
      const current = await this.requireChannel(channelId);
      const next: Channel = { ...change(current), updatedAt: this.deps.clock.now() };
      try {
        await this.deps.channelRepository.update(next, current);
        return next;
      } catch (error) {
        if (error instanceof ChannelChangedError && attempt < MAX_WRITE_ATTEMPTS) continue;
        throw error;
      }
    }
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
