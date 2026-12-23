import { NEW_ITEM_DEFAULTS } from '@aio/contract';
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
  ChannelRequestConflictError,
  CreateRequestTakenError,
  InvalidChannelInputError,
  InvalidFieldDefinitionError,
  validateLeanDescription,
  type Channel,
} from '../domain/channel.js';
import {
  assertOutputTypesMatchSteps,
  deriveReviewMap,
  validateOutputPlan,
} from '../domain/output-kinds.js';
import type {
  ChannelMetadataPatch,
  ChannelRepository,
  Clock,
  EntityIdGenerator,
  OpenProposalCounter,
  OutputPlanIntent,
  NewItemDefaultsRepository,
  SeriesRepository,
} from '../domain/ports.js';
import {
  listPresetsMetadata,
  presetFieldsForNiche,
  presetPlanForNiche,
} from '../domain/presets.js';

export interface ChannelsServiceDeps {
  channelRepository: ChannelRepository;
  seriesRepository?: SeriesRepository;
  /**
   * Counts the open assistant proposals that target a channel (REQ-ai-support-001 M3). The app
   * always wires it; a unit double that does not exercise proposals leaves it out, and then a
   * channel summary simply reports no open proposals.
   */
  openProposalCounter?: OpenProposalCounter;
  /** The owner's defaults for a new channel; a double that leaves it out gets the built-in ones. */
  newItemDefaultsRepository?: NewItemDefaultsRepository;
  idGenerator: EntityIdGenerator;
  clock: Clock;
}

export type { OpenProposalCounter };
const IDLE_ACTIVITY: ChannelActivitySummary = {
  producing: false,
  waitingCount: 0,
  activeItemsCount: 0,
};

/**
 * The activity summary of one channel: the series/episode counts plus `openProposals` while at
 * least one `open` assistant proposal targets it (REQ-ai-support-001 M3). With none, the field is
 * absent — the truthful "no proposed change" — instead of a permanent `openProposals: 0`.
 */
function activityWith(
  activity: ChannelActivitySummary,
  openProposals: number | undefined,
): ChannelActivitySummary {
  if (!openProposals || openProposals <= 0) {
    const { openProposals: _none, ...rest } = activity;
    return { ...rest };
  }
  return { ...activity, openProposals };
}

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
    const openProposals = this.deps.openProposalCounter
      ? await this.deps.openProposalCounter.countsForChannels(channels.map((c) => c.id))
      : undefined;
    return channels.map((c) =>
      toSummary(c, activityWith(activities?.get(c.id) ?? IDLE_ACTIVITY, openProposals?.get(c.id))),
    );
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
    const language =
      input.language?.trim() ||
      ((await this.deps.newItemDefaultsRepository?.get()) ?? NEW_ITEM_DEFAULTS).language;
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
      // Seeded from the niche preset in the same insert as the plan (REQ-channel-031 M2); every
      // definition is `filledBy: 'owner'`, so the new plan stays valid with no `fields` output.
      fieldDefinitions: presetFieldsForNiche(input.niche),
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
        // A repeat that names no language matches, even if the default changed in between.
        (!input.language?.trim() || storedPayload.language === language);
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

    // Only the metadata fields given are written, under the repository's row lock; the others keep
    // their committed value (REQ-channel-025 M1, M2). No read before the write.
    const patch: ChannelMetadataPatch = {
      id: input.channelId,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(language !== undefined ? { language } : {}),
      updatedAt: this.deps.clock.now(),
    };
    await this.deps.channelRepository.update(patch);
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

    // The intent only: the types, the request's salvage when given, and its base. The repository
    // takes the locked `salvage` when it is omitted and prunes `givenTo` inside the same
    // transaction (REQ-channel-020 M4, REQ-channel-022, REQ-channel-025 M1, M5).
    const plan: OutputPlanIntent = {
      types,
      ...(input.salvage !== undefined ? { salvage: input.salvage } : {}),
    };
    await this.deps.channelRepository.updateOutputPlan(input.channelId, plan, input.basePlan, now);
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

    // The request's definitions as sent: the repository validates, prunes and slugs them against
    // the locked plan and definitions inside its transaction (REQ-channel-025 M1, M3).
    await this.deps.channelRepository.updateFieldDefinitions(
      input.channelId,
      input.level,
      input.definitions,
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

  async setFieldValues(
    input: SetFieldValuesInput,
    options?: { actor: 'owner' | 'agent' },
  ): Promise<FieldValuesOutput> {
    // The patch itself goes to the repository, which validates its keys and kinds against the
    // locked active definitions, merges it under the row lock and answers the stored map after
    // the write (REQ-channel-011 M1, M5; REQ-channel-025 M1, M4). No read before the write.
    const stored = await this.deps.channelRepository.setFieldValues(
      input.channelId,
      input.level,
      input.entityId,
      input.values,
      this.deps.clock.now(),
      this.deps.idGenerator.nextId(),
      options,
    );

    return {
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values: stored,
    };
  }

  private async getActivity(channelId: string): Promise<ChannelActivitySummary> {
    const [activity, openProposals] = await Promise.all([
      this.deps.seriesRepository
        ? this.deps.seriesRepository.getChannelActivity(channelId)
        : Promise.resolve({ ...IDLE_ACTIVITY }),
      this.deps.openProposalCounter
        ? this.deps.openProposalCounter
            .countsForChannels([channelId])
            .then((counts) => counts.get(channelId))
        : Promise.resolve(undefined),
    ]);
    return activityWith(activity, openProposals);
  }

  private async detailOf(channel: Channel): Promise<ChannelDetail> {
    const [channelFieldValues, activity] = await Promise.all([
      this.deps.channelRepository.getFieldValues(channel.id, 'channel', channel.id),
      this.getActivity(channel.id),
    ]);
    return toDetail(channel, channelFieldValues, activity);
  }

  private async requireChannel(channelId: string): Promise<Channel> {
    const channel = await this.deps.channelRepository.findById(channelId);
    if (!channel) {
      throw new ChannelNotFoundError(channelId);
    }
    return channel;
  }
}
