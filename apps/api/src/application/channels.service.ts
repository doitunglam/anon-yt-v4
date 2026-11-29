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
  ChannelNotFoundError,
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
import type {
  ChannelRepository,
  Clock,
  EntityIdGenerator,
  SeriesRepository,
} from '../domain/ports.js';
import { listPresetsMetadata, presetPlanForNiche } from '../domain/presets.js';

export interface ChannelsServiceDeps {
  channelRepository: ChannelRepository;
  seriesRepository?: SeriesRepository;
  idGenerator: EntityIdGenerator;
  clock: Clock;
}

const IDLE_ACTIVITY: ChannelActivitySummary = {
  producing: false,
  waitingCount: 0,
  activeItemsCount: 0,
};

function toDetail(
  channel: Channel,
  channelFieldValues: FieldValuesMap,
  activity: ChannelActivitySummary = IDLE_ACTIVITY,
): ChannelDetail {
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
    activity: { ...activity },
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  };
}

function toSummary(
  channel: Channel,
  activity: ChannelActivitySummary = IDLE_ACTIVITY,
): ChannelSummary {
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
    activity: { ...activity },
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
  };
}

export class ChannelsService {
  constructor(private readonly deps: ChannelsServiceDeps) {}

  async listChannels(): Promise<ChannelSummary[]> {
    const channels = await this.deps.channelRepository.listAll();
    const activities = this.deps.seriesRepository
      ? await this.deps.seriesRepository.listChannelActivities(channels.map((c) => c.id))
      : undefined;
    return channels.map((c) => toSummary(c, activities?.get(c.id) ?? IDLE_ACTIVITY));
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
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.channelRepository.create(channel);
    return toDetail(channel, {});
  }

  async getChannel(input: GetChannelInput): Promise<ChannelDetail> {
    const channel = await this.requireChannel(input.channelId);
    const [channelFieldValues, activity] = await Promise.all([
      this.deps.channelRepository.getFieldValues(channel.id, 'channel', channel.id),
      this.getActivity(channel.id),
    ]);
    return toDetail(channel, channelFieldValues, activity);
  }

  async updateChannel(input: UpdateChannelInput): Promise<ChannelDetail> {
    const existing = await this.requireChannel(input.channelId);

    const name = input.name !== undefined ? input.name.trim() : existing.name;
    if (name.length === 0) {
      throw new InvalidChannelInputError('Channel name is required');
    }

    const description =
      input.description !== undefined
        ? validateLeanDescription(input.description)
        : existing.description;

    const language = input.language !== undefined ? input.language.trim() : existing.language;
    if (language.length === 0) {
      throw new InvalidChannelInputError('Channel language is required');
    }

    const updated: Channel = {
      ...existing,
      name,
      description,
      language,
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.channelRepository.update(updated);
    const channelFieldValues = await this.deps.channelRepository.getFieldValues(
      updated.id,
      'channel',
      updated.id,
    );
    return toDetail(updated, channelFieldValues);
  }

  async deleteChannel(input: DeleteChannelInput): Promise<OkOutput> {
    const deleted = await this.deps.channelRepository.delete(input.channelId);
    if (!deleted) {
      throw new ChannelNotFoundError(input.channelId);
    }
    return { ok: true };
  }

  async updateOutputPlan(input: UpdateOutputPlanInput): Promise<ChannelDetail> {
    const existing = await this.requireChannel(input.channelId);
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
    const updated: Channel = {
      ...existing,
      outputPlan: {
        types,
        salvage: input.salvage ?? existing.outputPlan.salvage,
      },
      fieldDefinitions: pruneStaleGivenTo(existing.fieldDefinitions, validOutputTypeIds),
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.channelRepository.update(updated);
    const channelFieldValues = await this.deps.channelRepository.getFieldValues(
      updated.id,
      'channel',
      updated.id,
    );
    return toDetail(updated, channelFieldValues);
  }

  async setStepReview(input: SetStepReviewInput): Promise<ChannelDetail> {
    const existing = await this.requireChannel(input.channelId);
    const nextApprover = input.mode === 'owner' ? 'owner' : 'agent';

    const updated: Channel = {
      ...existing,
      outputPlan: {
        ...existing.outputPlan,
        types: existing.outputPlan.types.map((t) =>
          t.step === input.step ? { ...t, approver: nextApprover } : t,
        ),
      },
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.channelRepository.update(updated);
    const channelFieldValues = await this.deps.channelRepository.getFieldValues(
      updated.id,
      'channel',
      updated.id,
    );
    return toDetail(updated, channelFieldValues);
  }

  async setFieldDefinitions(input: SetFieldDefinitionsInput): Promise<ChannelDetail> {
    const existing = await this.requireChannel(input.channelId);
    const validOutputTypeIds = new Set(existing.outputPlan.types.map((t) => t.id));
    const fieldDefinitions = mergeFieldDefinitions(
      existing.fieldDefinitions,
      input.level,
      input.definitions,
      validOutputTypeIds,
    );

    const updated: Channel = {
      ...existing,
      fieldDefinitions,
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.channelRepository.update(updated);
    const channelFieldValues = await this.deps.channelRepository.getFieldValues(
      updated.id,
      'channel',
      updated.id,
    );
    return toDetail(updated, channelFieldValues);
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
    const existing = await this.requireChannel(input.channelId);
    const currentValues = await this.deps.channelRepository.getFieldValues(
      input.channelId,
      input.level,
      input.entityId,
    );
    const mergedValues = mergeFieldValues(
      existing.fieldDefinitions,
      input.level,
      currentValues,
      input.values,
    );

    await this.deps.channelRepository.setFieldValues(
      input.channelId,
      input.level,
      input.entityId,
      mergedValues,
      this.deps.clock.now(),
      this.deps.idGenerator.nextId(),
    );

    return {
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values: mergedValues,
    };
  }

  private async getActivity(channelId: string): Promise<ChannelActivitySummary> {
    if (!this.deps.seriesRepository) {
      return { ...IDLE_ACTIVITY };
    }
    return this.deps.seriesRepository.getChannelActivity(channelId);
  }

  private async requireChannel(channelId: string): Promise<Channel> {
    const channel = await this.deps.channelRepository.findById(channelId);
    if (!channel) {
      throw new ChannelNotFoundError(channelId);
    }
    return channel;
  }
}
