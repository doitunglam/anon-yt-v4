import type {
  ActionDiffRow,
  AssistantItemKind,
  AssistantItemRef,
  AssistantMode,
  ProposalActionKind,
  ProposalActionStatus,
  UnderstoodRequest,
} from '@aio/contract';
import { randomUUID } from 'node:crypto';
import {
  AssistantConflictError,
  AssistantNotFoundError,
  AssistantValidationError,
  type AssistantRepository,
  type ProposalActionRecord,
} from '../domain/assistant.js';

/**
 * The single action catalogue (design.md → Key Design Decisions #2, REQ-ai-support-004).
 *
 * Every owner action across Channel, Series, Playbook and Video is declared once here. Assistant
 * tools are generated 1-to-1 from it, and every tool executes the SAME application service the UI
 * calls — never a repository — so every base-version check, status guard, row lock and
 * `CONFLICT`/`BAD_REQUEST`/`NOT_FOUND` rule applies identically to both callers.
 */

export type CatalogueDomain = 'channel' | 'series' | 'playbook' | 'video';

export interface CatalogueActionDescriptor {
  id: string;
  label: string;
  domain: CatalogueDomain;
  kind: ProposalActionKind;
  targetOf: string;
  inputSchema: { parse(value: unknown): Record<string, unknown> };
}

export interface AssistantToolContext {
  threadId: string;
  turnId: string;
  mode: AssistantMode;
  proposalId: string | null;
  understoodRequest: UnderstoodRequest;
}

export interface AssistantTool {
  id: string;
  label: string;
  execute(input: Record<string, unknown>): Promise<unknown>;
}

/** The domain application services the catalogue may call (never repositories). */
export interface ActionCatalogueDeps {
  channelsService?: object;
  seriesService?: object;
  playbookService?: object;
  episodesService?: object;
  productionSettingsService?: object;
  assistantRepository: AssistantRepository;
}

/** One service method resolved by name, so real services and their doubles both work. */
type Fn = (input: Record<string, unknown>) => Promise<unknown>;

function fn(source: object | undefined, ...names: string[]): Fn | null {
  if (!source) return null;
  const record = source as Record<string, unknown>;
  for (const name of names) {
    const candidate = record[name];
    if (typeof candidate === 'function') {
      return (input) => (candidate as (arg: unknown) => Promise<unknown>).call(source, input);
    }
  }
  return null;
}

function requireFn(source: object | undefined, label: string, ...names: string[]): Fn {
  const resolved = fn(source, ...names);
  if (!resolved) {
    throw new AssistantValidationError(`Action catalogue needs ${label}.${names[0]}`);
  }
  return resolved;
}

interface LiveState {
  item: AssistantItemRef;
  state: Record<string, unknown> | null;
}

interface ActionDefinition {
  id: string;
  label: string;
  domain: CatalogueDomain;
  kind: ProposalActionKind;
  targetOf: string;
  /** Required input keys, refused with `AssistantValidationError` when absent. */
  required: readonly string[];
  /** At least one of these inputs must be present. */
  anyOf?: readonly string[];
  /** The diffable fields of a quick-write. */
  fields: readonly string[];
  /** Reads the current target state without writing; `state: null` when unreadable. */
  read(deps: ActionCatalogueDeps, input: Record<string, unknown>): Promise<LiveState>;
  /** The service call that performs the action; returns the service's own result. */
  execute(deps: ActionCatalogueDeps, input: Record<string, unknown>): Promise<unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

function pick(record: Record<string, unknown> | null, fields: readonly string[]) {
  const out: Record<string, unknown> = {};
  if (!record) return out;
  for (const field of fields) {
    if (record[field] !== undefined) out[field] = record[field];
  }
  return out;
}

function fieldDiff(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  fields: readonly string[],
): ActionDiffRow[] {
  const diff: ActionDiffRow[] = [];
  for (const field of fields) {
    const a = before?.[field] ?? null;
    const b = after?.[field] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) diff.push({ field, before: a, after: b });
  }
  return diff;
}

function makeSchema(required: readonly string[], anyOf: readonly string[] = []) {
  return {
    parse(value: unknown): Record<string, unknown> {
      const record = asRecord(value);
      for (const key of required) {
        if (record[key] === undefined || record[key] === null || record[key] === '') {
          throw new AssistantValidationError(`Action input is missing "${key}"`);
        }
      }
      if (anyOf.length > 0 && anyOf.every((key) => record[key] === undefined)) {
        throw new AssistantValidationError(`Action input needs one of: ${anyOf.join(', ')}`);
      }
      return record;
    },
  };
}

const CHANNEL_FIELDS = ['name', 'description', 'language'] as const;
const SERIES_FIELDS = ['title', 'topic', 'episodeCount'] as const;
const PRODUCTION_SETTING_FIELDS = [
  'episodesInProduction',
  'seriesPlanReviewRounds',
  'playbookMoveReviewRounds',
  'episodeReviewRounds',
] as const;

async function readChannel(
  deps: ActionCatalogueDeps,
  channelId: string,
): Promise<Record<string, unknown> | null> {
  const get = fn(deps.channelsService, 'getChannel', 'get');
  if (!get) return null;
  return asRecord(await get({ channelId }));
}

async function readSeries(
  deps: ActionCatalogueDeps,
  seriesId: string,
): Promise<Record<string, unknown> | null> {
  const get = fn(deps.seriesService, 'getSeries', 'get');
  if (!get) return null;
  return asRecord(await get({ seriesId }));
}

function channelAction(
  id: string,
  label: string,
  required: readonly string[],
  serviceName:
    | 'createChannel'
    | 'updateChannel'
    | 'deleteChannel'
    | 'updateOutputPlan'
    | 'setStepReview'
    | 'setFieldDefinitions',
  alias: string,
  fields: readonly string[] = CHANNEL_FIELDS,
): ActionDefinition {
  return {
    id,
    label,
    domain: 'channel',
    kind: 'quick-write',
    targetOf: 'channel',
    required,
    fields,
    async read(deps, input) {
      const channelId = String(input.channelId);
      const detail = await readChannel(deps, channelId);
      return {
        item: { kind: 'channel', id: channelId, title: String(detail?.name ?? channelId) },
        state: detail ? { ...pick(detail, fields), updatedAt: detail.updatedAt } : null,
      };
    },
    execute: (deps, input) =>
      requireFn(deps.channelsService, 'ChannelsService', serviceName, alias)(input),
  };
}

function seriesAction(
  id: string,
  label: string,
  required: readonly string[],
  serviceName: string,
  kind: ProposalActionKind,
  fields: readonly string[] = SERIES_FIELDS,
  alias = 'update',
): ActionDefinition {
  return {
    id,
    label,
    domain: 'series',
    kind,
    targetOf: 'series',
    required,
    fields: kind === 'workflow' ? [] : fields,
    async read(deps, input) {
      const seriesId = String(input.seriesId);
      const detail = await readSeries(deps, seriesId);
      return {
        item: { kind: 'series', id: seriesId, title: String(detail?.title ?? seriesId) },
        state: detail
          ? {
              ...pick(detail, kind === 'workflow' ? [] : fields),
              planStatus: detail.planStatus,
              updatedAt: detail.updatedAt,
            }
          : null,
      };
    },
    execute: (deps, input) =>
      requireFn(deps.seriesService, 'SeriesService', serviceName, alias)(input),
  };
}

function workflowAction(
  id: string,
  label: string,
  domain: CatalogueDomain,
  targetOf: string,
  required: readonly string[],
  serviceOwner: 'playbookService' | 'episodesService',
  serviceName: string,
  alias: string,
  itemOf: (input: Record<string, unknown>) => AssistantItemRef,
): ActionDefinition {
  return {
    id,
    label,
    domain,
    kind: 'workflow',
    targetOf,
    required,
    fields: [],
    async read(_deps, input) {
      return { item: itemOf(input), state: null };
    },
    execute: (deps, input) =>
      requireFn(deps[serviceOwner], serviceOwner, serviceName, alias)(input),
  };
}

/** The 27 owner actions (REQ-ai-support-004 M1). */
export const ACTION_IDS = [
  'channel.create',
  'channel.update',
  'channel.delete',
  'channel.updateOutputPlan',
  'channel.setStepReview',
  'channel.setFieldDefinitions',
  'channel.setFieldValues',
  'series.create',
  'series.update',
  'series.delete',
  'series.startPlan',
  'series.approvePlan',
  'series.reworkPlan',
  'series.retryPlanTask',
  'playbook.createMove',
  'playbook.resolveSceneNeed',
  'playbook.buildVersion',
  'playbook.approveVersion',
  'playbook.rejectVersion',
  'playbook.reviseMove',
  'playbook.retryMoveBuild',
  'episode.produce',
  'episode.approveOutput',
  'episode.rework',
  'episode.retry',
  'episode.cancel',
  'production.updateSettings',
] as const;

export interface HeldActionOutcome {
  actionId: string;
  status: ProposalActionStatus;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  runId?: string | null;
  reason?: string | null;
}

export class ActionCatalogueService {
  private readonly definitions: ActionDefinition[];

  constructor(private readonly deps: ActionCatalogueDeps) {
    this.definitions = buildDefinitions();
  }

  listActions(): CatalogueActionDescriptor[] {
    return this.definitions.map((definition) => ({
      id: definition.id,
      label: definition.label,
      domain: definition.domain,
      kind: definition.kind,
      targetOf: definition.targetOf,
      inputSchema: makeSchema(definition.required, definition.anyOf),
    }));
  }

  /**
   * Generates the 1-to-1 assistant tools for one turn. The turn's virtual overlay (ids allocated
   * by an earlier held create) lives in this closure, so concurrent turns never share `mode`,
   * `proposalId`, `understoodRequest`, or overlay (REQ-ai-support-004 M3, REQ-ai-support-005 M2).
   */
  buildAssistantTools(ctx: AssistantToolContext): AssistantTool[] {
    const overlay = new Map<string, AssistantItemRef>();
    return this.definitions.map((definition) => ({
      id: definition.id,
      label: definition.label,
      execute: (input: Record<string, unknown>) => this.run(definition, input, ctx, overlay),
    }));
  }

  /** Executes one catalogue action directly through its application service. */
  async executeAction(
    actionId: string,
    input: Record<string, unknown>,
  ): Promise<unknown> {
    const definition = this.find(actionId);
    const parsed = makeSchema(definition.required, definition.anyOf).parse(input);
    return definition.execute(this.deps, parsed);
  }

  /**
   * Applies one held action through its application service (REQ-ai-support-006 M1, M2). A
   * quick-write first compares the target's live `updatedAt` to the captured `baseSnapshot`: an
   * owner edit wins and the action is refused with `"Changed since proposed"`.
   */
  async applyHeldAction(action: ProposalActionRecord): Promise<HeldActionOutcome> {
    const definition = this.find(action.actionId);

    if (definition.kind === 'workflow') {
      const result = asRecord(await definition.execute(this.deps, action.input));
      return {
        actionId: action.id,
        status: 'running',
        runId: typeof result.runId === 'string' ? result.runId : null,
      };
    }

    const live = await definition.read(this.deps, action.input);
    if (
      action.baseSnapshot &&
      action.baseSnapshot.updatedAt !== undefined &&
      JSON.stringify(live.state?.updatedAt ?? null) !==
        JSON.stringify(action.baseSnapshot.updatedAt ?? null)
    ) {
      throw new AssistantConflictError('Changed since proposed');
    }
    const beforeSnapshot = live.state ?? pick(action.baseSnapshot, definition.fields);
    const result = asRecord(await definition.execute(this.deps, action.input));
    const afterSnapshot: Record<string, unknown> = { ...beforeSnapshot };
    for (const [key, value] of Object.entries(pick(result, definition.fields))) {
      afterSnapshot[key] = value;
    }
    if (typeof result.updatedAt === 'string') afterSnapshot.updatedAt = result.updatedAt;
    return {
      actionId: action.id,
      status: 'applied',
      beforeSnapshot,
      afterSnapshot,
    };
  }

  /**
   * Undoes one applied quick-write: refuses with `CONFLICT` (`"Changed since"`) when the target no
   * longer matches `afterSnapshot`, else restores `beforeSnapshot` through the application service
   * (REQ-ai-support-007 M2, M3).
   */
  async undoAction(action: ProposalActionRecord): Promise<void> {
    if (action.kind !== 'quick-write') {
      throw new AssistantConflictError('Workflow actions cannot be undone');
    }
    const definition = this.find(action.actionId);
    const live = await definition.read(this.deps, action.input);

    if (action.afterSnapshot) {
      // Compare exactly the fields the applied action recorded: a target that moved in any of
      // them since was edited by the owner and Undo must refuse (REQ-ai-support-007 M3).
      const compared = Object.keys(action.afterSnapshot).filter(
        (field) => field !== 'updatedAt' && definition.fields.includes(field),
      );
      const expected = pick(action.afterSnapshot, compared);
      const actual = pick(live.state, compared);
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        throw new AssistantConflictError('Changed since');
      }
    }

    const before = action.beforeSnapshot ?? {};
    if (action.actionId === 'channel.update') {
      const update = requireFn(this.deps.channelsService, 'ChannelsService', 'updateChannel', 'update');
      const input: Record<string, unknown> = { channelId: action.input.channelId };
      for (const field of CHANNEL_FIELDS) {
        if (before[field] !== undefined) input[field] = before[field];
      }
      await update(input);
      return;
    }
    if (action.actionId === 'series.update') {
      const update = requireFn(this.deps.seriesService, 'SeriesService', 'updateSeries', 'update');
      const input: Record<string, unknown> = { seriesId: action.input.seriesId };
      for (const field of SERIES_FIELDS) {
        if (before[field] !== undefined) input[field] = before[field];
      }
      await update(input);
      return;
    }
    throw new AssistantConflictError(`Action ${action.actionId} cannot be undone`);
  }

  /** Routes one tool call through Propose (hold) or YOLO (execute now). */
  private async run(
    definition: ActionDefinition,
    rawInput: Record<string, unknown>,
    ctx: AssistantToolContext,
    overlay: Map<string, AssistantItemRef>,
  ): Promise<unknown> {
    const input = makeSchema(definition.required, definition.anyOf).parse(rawInput);
    if (ctx.mode === 'propose') {
      return this.hold(definition, input, ctx, overlay);
    }
    return this.yolo(definition, input, ctx);
  }

  /** Propose: validate against the overlaid state and append a `held` action, zero writes. */
  private async hold(
    definition: ActionDefinition,
    input: Record<string, unknown>,
    ctx: AssistantToolContext,
    overlay: Map<string, AssistantItemRef>,
  ): Promise<unknown> {
    if (!ctx.proposalId) {
      throw new AssistantConflictError('A propose turn needs an open proposal');
    }

    // A newly proposed create allocates a deterministic id and registers its virtual item.
    if (definition.id === 'channel.create') {
      const allocatedId = `ch_new_${randomUUID()}`;
      overlay.set(allocatedId, {
        kind: 'channel',
        id: allocatedId,
        title: String(input.name),
      });
      await this.deps.assistantRepository.recordHeldProposalAction(
        {
          proposalId: ctx.proposalId,
          actionId: definition.id,
          label: definition.label,
          kind: definition.kind,
          item: { kind: 'channel', id: allocatedId, title: String(input.name) },
          input: { ...input, channelId: allocatedId },
          baseSnapshot: null,
          diff: [],
        },
        new Date(),
      );
      return { allocatedId };
    }

    const overlaid = input.entityId ? overlay.get(String(input.entityId)) : undefined;
    const live = overlaid ? { item: overlaid, state: null } : await definition.read(this.deps, input);
    const item = overlaid ?? live.item;
    const after = overlaid ? null : this.proposedState(definition, live.state, input);
    const diff = overlaid ? [] : fieldDiff(live.state, after, definition.fields);

    return this.deps.assistantRepository.recordHeldProposalAction(
      {
        proposalId: ctx.proposalId,
        actionId: definition.id,
        label: definition.label,
        kind: definition.kind,
        item,
        input,
        baseSnapshot: live.state,
        diff,
      },
      new Date(),
    );
  }

  /** YOLO: execute immediately through the application service and record an `applied` card. */
  private async yolo(
    definition: ActionDefinition,
    input: Record<string, unknown>,
    ctx: AssistantToolContext,
  ): Promise<unknown> {
    const live = await definition.read(this.deps, input);
    try {
      const result = await definition.execute(this.deps, input);
      if (definition.kind === 'workflow') {
        const runId =
          typeof asRecord(result).runId === 'string' ? (asRecord(result).runId as string) : null;
        await this.record(ctx, definition, input, live.item, {
          beforeSnapshot: null,
          afterSnapshot: null,
          diff: [],
          status: 'running',
          runId,
        });
        return result;
      }
      const beforeSnapshot = live.state;
      const afterSnapshot: Record<string, unknown> = { ...(live.state ?? {}) };
      for (const [key, value] of Object.entries(pick(asRecord(result), definition.fields))) {
        afterSnapshot[key] = value;
      }
      if (typeof asRecord(result).updatedAt === 'string') {
        afterSnapshot.updatedAt = asRecord(result).updatedAt;
      }
      const diff = fieldDiff(beforeSnapshot, afterSnapshot, definition.fields);
      await this.record(ctx, definition, input, live.item, {
        beforeSnapshot,
        afterSnapshot,
        diff,
        status: 'applied',
        runId: null,
      });
      return result;
    } catch (error) {
      if (error instanceof AssistantConflictError || error instanceof AssistantValidationError) {
        await this.record(ctx, definition, input, live.item, {
          beforeSnapshot: live.state,
          afterSnapshot: null,
          diff: [],
          status: 'refused',
          runId: null,
          reason: error.message,
        });
      }
      throw error;
    }
  }

  private async record(
    ctx: AssistantToolContext,
    definition: ActionDefinition,
    input: Record<string, unknown>,
    item: AssistantItemRef,
    outcome: {
      beforeSnapshot: Record<string, unknown> | null;
      afterSnapshot: Record<string, unknown> | null;
      diff: ActionDiffRow[];
      status: ProposalActionStatus;
      runId: string | null;
      reason?: string;
    },
  ): Promise<void> {
    await this.deps.assistantRepository.recordYoloProposalAction(
      {
        proposalId: ctx.proposalId ?? undefined,
        threadId: ctx.threadId,
        turnId: ctx.turnId,
        understoodRequest: ctx.understoodRequest,
        actionId: definition.id,
        label: definition.label,
        kind: definition.kind,
        item,
        input,
        beforeSnapshot: outcome.beforeSnapshot,
        afterSnapshot: outcome.afterSnapshot,
        diff: outcome.diff,
        status: outcome.status,
        runId: outcome.runId,
        reason: outcome.reason ?? null,
      },
      new Date(),
    );
  }

  /** The state the action would leave, computed from the input alone (for the diff). */
  private proposedState(
    definition: ActionDefinition,
    state: Record<string, unknown> | null,
    input: Record<string, unknown>,
  ): Record<string, unknown> | null {
    const next: Record<string, unknown> = { ...(state ?? {}) };
    for (const field of definition.fields) {
      if (input[field] !== undefined) next[field] = input[field];
    }
    return next;
  }

  private find(actionId: string): ActionDefinition {
    const definition = this.definitions.find((d) => d.id === actionId);
    if (!definition) throw new AssistantNotFoundError(`Catalogue action ${actionId} not found`);
    return definition;
  }
}

function buildDefinitions(): ActionDefinition[] {
  return [
    // --- Channel ---------------------------------------------------------
    channelAction('channel.create', 'Create channel', ['name', 'niche'], 'createChannel', 'create'),
    channelAction(
      'channel.update',
      'Update channel',
      ['channelId'],
      'updateChannel',
      'update',
    ),
    channelAction('channel.delete', 'Delete channel', ['channelId'], 'deleteChannel', 'delete', []),
    channelAction(
      'channel.updateOutputPlan',
      'Update output plan',
      ['channelId', 'types', 'basePlan'],
      'updateOutputPlan',
      'updateOutputPlan',
      ['outputPlan'],
    ),
    channelAction(
      'channel.setStepReview',
      'Set step review',
      ['channelId', 'step', 'mode'],
      'setStepReview',
      'setStepReview',
      ['reviewMap'],
    ),
    channelAction(
      'channel.setFieldDefinitions',
      'Set field definitions',
      ['channelId', 'level', 'definitions', 'baseDefinitions'],
      'setFieldDefinitions',
      'setFieldDefinitions',
      ['fieldDefinitions'],
    ),
    {
      id: 'channel.setFieldValues',
      label: 'Set field values',
      domain: 'channel',
      kind: 'quick-write',
      targetOf: 'channel',
      required: ['channelId', 'level', 'entityId', 'values'],
      fields: [],
      async read(_deps, input) {
        const level = String(input.level);
        const kind: AssistantItemKind =
          level === 'series' ? 'series' : level === 'episode' ? 'episode' : 'channel';
        const entityId = String(input.entityId);
        return { item: { kind, id: entityId, title: entityId }, state: null };
      },
      execute: (deps, input) =>
        requireFn(deps.channelsService, 'ChannelsService', 'setFieldValues', 'setFieldValues')(input),
    },

    // --- Series ----------------------------------------------------------
    {
      id: 'series.create',
      label: 'Create series',
      domain: 'series',
      kind: 'quick-write',
      targetOf: 'series',
      required: ['channelId', 'title'],
      fields: SERIES_FIELDS,
      async read(_deps, input) {
        return { item: { kind: 'series', id: 'new', title: String(input.title) }, state: null };
      },
      execute: (deps, input) =>
        requireFn(deps.seriesService, 'SeriesService', 'createSeries', 'create')(input),
    },
    seriesAction('series.update', 'Update series', ['seriesId'], 'updateSeries', 'quick-write'),
    seriesAction('series.delete', 'Delete series', ['seriesId'], 'deleteSeries', 'quick-write', [], 'delete'),
    seriesAction('series.startPlan', 'Start series plan', ['seriesId'], 'startPlan', 'workflow', [], 'startPlan'),
    seriesAction(
      'series.approvePlan',
      'Approve series plan',
      ['seriesId'],
      'approvePlan',
      'workflow',
      [],
      'approvePlan',
    ),
    seriesAction(
      'series.reworkPlan',
      'Rework series plan',
      ['seriesId', 'notes'],
      'reworkPlan',
      'workflow',
      [],
      'reworkPlan',
    ),
    seriesAction(
      'series.retryPlanTask',
      'Retry series plan task',
      ['seriesId'],
      'retryPlanTask',
      'workflow',
      [],
      'retryPlanTask',
    ),

    // --- Playbook --------------------------------------------------------
    {
      id: 'playbook.createMove',
      label: 'Create move',
      domain: 'playbook',
      kind: 'quick-write',
      targetOf: 'move',
      required: ['key', 'name', 'intent', 'evidenceTypes'],
      fields: [],
      async read(_deps, input) {
        return { item: { kind: 'move', id: 'new', title: String(input.name) }, state: null };
      },
      execute: (deps, input) =>
        requireFn(deps.playbookService, 'PlaybookService', 'createMove', 'createMove')(input),
    },
    workflowAction(
      'playbook.resolveSceneNeed',
      'Resolve scene need',
      'playbook',
      'move',
      ['sceneNeed'],
      'playbookService',
      'resolveSceneNeed',
      'resolveSceneNeed',
      () => ({ kind: 'move', id: 'new', title: 'Scene need' }),
    ),
    workflowAction(
      'playbook.buildVersion',
      'Build move version',
      'playbook',
      'move',
      ['versionId'],
      'playbookService',
      'buildVersion',
      'buildVersion',
      (input) => ({ kind: 'move', id: String(input.versionId), title: String(input.versionId) }),
    ),
    workflowAction(
      'playbook.approveVersion',
      'Approve move version',
      'playbook',
      'move',
      ['versionId'],
      'playbookService',
      'approveVersion',
      'approveVersion',
      (input) => ({ kind: 'move', id: String(input.versionId), title: String(input.versionId) }),
    ),
    workflowAction(
      'playbook.rejectVersion',
      'Reject move version',
      'playbook',
      'move',
      ['versionId'],
      'playbookService',
      'rejectVersion',
      'rejectVersion',
      (input) => ({ kind: 'move', id: String(input.versionId), title: String(input.versionId) }),
    ),
    workflowAction(
      'playbook.reviseMove',
      'Revise move',
      'playbook',
      'move',
      ['moveId', 'notes'],
      'playbookService',
      'reviseMove',
      'reviseMove',
      (input) => ({ kind: 'move', id: String(input.moveId), title: String(input.moveId) }),
    ),
    workflowAction(
      'playbook.retryMoveBuild',
      'Retry move build',
      'playbook',
      'move',
      ['versionId'],
      'playbookService',
      'retryMoveBuild',
      'retryMoveBuild',
      (input) => ({ kind: 'move', id: String(input.versionId), title: String(input.versionId) }),
    ),

    // --- Video -----------------------------------------------------------
    workflowAction(
      'episode.produce',
      'Produce episode',
      'video',
      'episode',
      ['episodeId'],
      'episodesService',
      'produce',
      'produce',
      (input) => ({ kind: 'episode', id: String(input.episodeId), title: String(input.episodeId) }),
    ),
    workflowAction(
      'episode.approveOutput',
      'Approve episode output',
      'video',
      'episode',
      ['episodeId', 'outputId'],
      'episodesService',
      'approveOutput',
      'approveOutput',
      (input) => ({ kind: 'episode', id: String(input.episodeId), title: String(input.episodeId) }),
    ),
    workflowAction(
      'episode.rework',
      'Rework episode step',
      'video',
      'episode',
      ['episodeId', 'step', 'notes'],
      'episodesService',
      'rework',
      'rework',
      (input) => ({ kind: 'episode', id: String(input.episodeId), title: String(input.episodeId) }),
    ),
    workflowAction(
      'episode.retry',
      'Retry episode task',
      'video',
      'episode',
      ['episodeId'],
      'episodesService',
      'retry',
      'retry',
      (input) => ({ kind: 'episode', id: String(input.episodeId), title: String(input.episodeId) }),
    ),
    workflowAction(
      'episode.cancel',
      'Cancel episode',
      'video',
      'episode',
      ['episodeId'],
      'episodesService',
      'cancel',
      'cancel',
      (input) => ({ kind: 'episode', id: String(input.episodeId), title: String(input.episodeId) }),
    ),
    {
      id: 'production.updateSettings',
      label: 'Update production settings',
      domain: 'video',
      kind: 'quick-write',
      targetOf: 'production',
      required: [],
      anyOf: PRODUCTION_SETTING_FIELDS,
      fields: PRODUCTION_SETTING_FIELDS,
      async read(deps) {
        const get = fn(deps.productionSettingsService, 'getSettings', 'getSettings');
        return {
          item: { kind: 'episode', id: 'production', title: 'Production' },
          state: get ? asRecord(await get({})) : null,
        };
      },
      execute: (deps, input) =>
        requireFn(
          deps.productionSettingsService,
          'ProductionSettingsService',
          'updateSettings',
          'updateSettings',
        )(input),
    },
  ];
}
