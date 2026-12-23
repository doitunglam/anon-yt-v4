import { eventIterator, oc } from '@orpc/contract';
import {
  ApplyProposalInputSchema,
  ApplyProposalOutputSchema,
  AssistantStreamInputSchema,
  AssistantThreadDetailSchema,
  CancelAssistantTurnInputSchema,
  CancelAssistantTurnOutputSchema,
  DiscardProposalInputSchema,
  DiscardProposalOutputSchema,
  GetAssistantThreadInputSchema,
  ListAssistantProposalsInputSchema,
  ListAssistantProposalsOutputSchema,
  ListCatalogueActionsOutputSchema,
  ListOpenProposalsInputSchema,
  ListOpenProposalsOutputSchema,
  SendAssistantMessageInputSchema,
  SendAssistantMessageOutputSchema,
  SteerAssistantTurnInputSchema,
  SteerAssistantTurnOutputSchema,
  UndoActionInputSchema,
  UndoActionOutputSchema,
} from './assistant-schemas.js';
import {
  RunAssistantToolInputSchema,
  RunAssistantToolOutputSchema,
} from './assistant-tool-schemas.js';
import {
  ChannelDetailSchema,
  CreateChannelInputSchema,
  DeleteChannelInputSchema,
  FieldValuesOutputSchema,
  GetChannelInputSchema,
  GetFieldValuesInputSchema,
  ListChannelsOutputSchema,
  ListPresetsOutputSchema,
  SetFieldDefinitionsInputSchema,
  SetFieldValuesInputSchema,
  SetStepReviewInputSchema,
  UpdateChannelInputSchema,
  UpdateOutputPlanInputSchema,
} from './channel-schemas.js';
import { AgentEventSchema } from './events.js';
import {
  ApproveEpisodeOutputInputSchema,
  ApproveEpisodeOutputOutputSchema,
  CancelEpisodeInputSchema,
  CancelEpisodeOutputSchema,
  EpisodeCompositionInputSchema,
  EpisodeCompositionPropsSchema,
  EpisodeDetailSchema,
  EpisodeEventsInputSchema,
  GetEpisodeInputSchema,
  ProduceEpisodeInputSchema,
  ProduceEpisodeOutputSchema,
  ProductionSettingsSchema,
  RetryEpisodeInputSchema,
  RetryEpisodeOutputSchema,
  ReworkEpisodeInputSchema,
  ReworkEpisodeOutputSchema,
  UpdateProductionSettingsInputSchema,
} from './episode-schemas.js';
import {
  NewItemDefaultsSchema,
  UpdateNewItemDefaultsInputSchema,
} from './new-item-defaults-schemas.js';
import {
  ApproveMoveVersionInputSchema,
  ApproveMoveVersionOutputSchema,
  BuildMoveVersionInputSchema,
  BuildMoveVersionOutputSchema,
  CreateMoveInputSchema,
  CreateMoveOutputSchema,
  CreateMoveUseInputSchema,
  GetMoveInputSchema,
  ListMoveUsesInputSchema,
  ListMoveUsesOutputSchema,
  ListMovesOutputSchema,
  MoveDetailSchema,
  MoveEventsInputSchema,
  MoveUseSchema,
  RejectMoveVersionInputSchema,
  RejectMoveVersionOutputSchema,
  ResolveSceneNeedOutputSchema,
  RetryMoveBuildInputSchema,
  RetryMoveBuildOutputSchema,
  ReviseMoveInputSchema,
  ReviseMoveOutputSchema,
  SceneNeedInputSchema,
} from './playbook-schemas.js';
import {
  ApproveJobInputSchema,
  CancelJobInputSchema,
  CreateJobInputSchema,
  CreateJobOutputSchema,
  GetJobInputSchema,
  HealthStatusSchema,
  JobEventsInputSchema,
  JobSchema,
  ListJobsOutputSchema,
  OkOutputSchema,
} from './schemas.js';
import {
  ApproveSeriesPlanInputSchema,
  ApproveSeriesPlanOutputSchema,
  CreateSeriesInputSchema,
  DeleteSeriesInputSchema,
  GetSeriesInputSchema,
  ListSeriesInputSchema,
  ListSeriesOutputSchema,
  RetrySeriesPlanTaskInputSchema,
  RetrySeriesPlanTaskOutputSchema,
  ReworkSeriesPlanInputSchema,
  ReworkSeriesPlanOutputSchema,
  SeriesDetailSchema,
  SeriesPlanEventsInputSchema,
  StartSeriesPlanInputSchema,
  StartSeriesPlanOutputSchema,
  UpdateSeriesInputSchema,
} from './series-schemas.js';

export const contract = {
  health: {
    get: oc
      .route({
        method: 'GET',
        path: '/health',
        summary: 'Get API health status',
      })
      .output(HealthStatusSchema),
  },
  jobs: {
    create: oc
      .route({
        method: 'POST',
        path: '/jobs',
        summary: 'Enqueue a new agent job',
      })
      .input(CreateJobInputSchema)
      .output(CreateJobOutputSchema),
    get: oc
      .route({
        method: 'GET',
        path: '/jobs/{runId}',
        summary: 'Get job status by runId',
      })
      .input(GetJobInputSchema)
      .output(JobSchema),
    list: oc
      .route({
        method: 'GET',
        path: '/jobs',
        summary: 'List all agent jobs',
      })
      .output(ListJobsOutputSchema),
    events: oc
      .route({
        method: 'GET',
        path: '/jobs/{runId}/events',
        summary: 'Stream job events via SSE (resumable by seq)',
      })
      .input(JobEventsInputSchema)
      .output(eventIterator(AgentEventSchema)),
    approve: oc
      .route({
        method: 'POST',
        path: '/jobs/{runId}/approve',
        summary: 'Approve or reject a paused agent job',
      })
      .input(ApproveJobInputSchema)
      .output(OkOutputSchema),
    cancel: oc
      .route({
        method: 'POST',
        path: '/jobs/{runId}/cancel',
        summary: 'Cancel a running or queued agent job',
      })
      .input(CancelJobInputSchema)
      .output(OkOutputSchema),
  },
  channels: {
    list: oc
      .route({
        method: 'GET',
        path: '/channels',
        summary: 'List all channels with summaries and minimal activity',
      })
      .output(ListChannelsOutputSchema),
    listPresets: oc
      .route({
        method: 'GET',
        path: '/channels/presets',
        summary: 'List available niche presets, episode steps, and output kind metadata',
      })
      .output(ListPresetsOutputSchema),
    create: oc
      .route({
        method: 'POST',
        path: '/channels',
        summary: 'Create a new channel seeded from a niche preset or custom empty plan',
      })
      .input(CreateChannelInputSchema)
      .output(ChannelDetailSchema),
    get: oc
      .route({
        method: 'GET',
        path: '/channels/{channelId}',
        summary:
          'Get full channel detail including output plan, validation, review map, and fields',
      })
      .input(GetChannelInputSchema)
      .output(ChannelDetailSchema),
    update: oc
      .route({
        method: 'PATCH',
        path: '/channels/{channelId}',
        summary: 'Update channel name, language, or lean description',
      })
      .input(UpdateChannelInputSchema)
      .output(ChannelDetailSchema),
    delete: oc
      .route({
        method: 'DELETE',
        path: '/channels/{channelId}',
        summary: 'Delete a channel and cascade its output plan and custom field values',
      })
      .input(DeleteChannelInputSchema)
      .output(OkOutputSchema),
    updateOutputPlan: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/output-plan',
        summary: 'Replace channel output types and salvage mode',
      })
      .input(UpdateOutputPlanInputSchema)
      .output(ChannelDetailSchema),
    setStepReview: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/review-map/{step}',
        summary: 'Bulk-set approvers for all output types in a step',
      })
      .input(SetStepReviewInputSchema)
      .output(ChannelDetailSchema),
    setFieldDefinitions: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/fields/{level}',
        summary: 'Replace active custom field definitions for a level (soft-removing omitted keys)',
      })
      .input(SetFieldDefinitionsInputSchema)
      .output(ChannelDetailSchema),
    getFieldValues: oc
      .route({
        method: 'GET',
        path: '/channels/{channelId}/field-values/{level}/{entityId}',
        summary: 'Read stored custom field values for a channel, series, or episode entity',
      })
      .input(GetFieldValuesInputSchema)
      .output(FieldValuesOutputSchema),
    setFieldValues: oc
      .route({
        method: 'PUT',
        path: '/channels/{channelId}/field-values/{level}/{entityId}',
        summary: 'Merge owner-filled custom field values (null clears a key)',
      })
      .input(SetFieldValuesInputSchema)
      .output(FieldValuesOutputSchema),
  },
  series: {
    list: oc
      .route({
        method: 'GET',
        path: '/channels/{channelId}/series',
        summary: 'List all series belonging to a channel',
      })
      .input(ListSeriesInputSchema)
      .output(ListSeriesOutputSchema),
    create: oc
      .route({
        method: 'POST',
        path: '/channels/{channelId}/series',
        summary: 'Create a new series under a channel',
      })
      .input(CreateSeriesInputSchema)
      .output(SeriesDetailSchema),
    get: oc
      .route({
        method: 'GET',
        path: '/series/{seriesId}',
        summary:
          'Get full series detail, plan, scoped review run, planned episodes, and series custom fields',
      })
      .input(GetSeriesInputSchema)
      .output(SeriesDetailSchema),
    update: oc
      .route({
        method: 'PATCH',
        path: '/series/{seriesId}',
        summary: 'Update series metadata (title, topic, episodeCount)',
      })
      .input(UpdateSeriesInputSchema)
      .output(SeriesDetailSchema),
    delete: oc
      .route({
        method: 'DELETE',
        path: '/series/{seriesId}',
        summary: 'Delete a series and cascade its planned episodes and custom field values',
      })
      .input(DeleteSeriesInputSchema)
      .output(OkOutputSchema),
    startPlan: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan',
        summary: 'Validate channel output plan readiness and enqueue a series-plan job',
      })
      .input(StartSeriesPlanInputSchema)
      .output(StartSeriesPlanOutputSchema),
    approvePlan: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan/approve',
        summary: 'Approve a proposed series plan to materialize ordered planned episodes',
      })
      .input(ApproveSeriesPlanInputSchema)
      .output(ApproveSeriesPlanOutputSchema),
    reworkPlan: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan/rework',
        summary: 'Rework a series plan with owner notes while preserving non-planned episodes',
      })
      .input(ReworkSeriesPlanInputSchema)
      .output(ReworkSeriesPlanOutputSchema),
    retryPlanTask: oc
      .route({
        method: 'POST',
        path: '/series/{seriesId}/plan/retry',
        summary: 'Retry only the failed task on a failed series plan run',
      })
      .input(RetrySeriesPlanTaskInputSchema)
      .output(RetrySeriesPlanTaskOutputSchema),
    planEvents: oc
      .route({
        method: 'GET',
        path: '/series/{seriesId}/plan/events',
        summary: 'Stream series plan job events via SSE (resumable by seq)',
      })
      .input(SeriesPlanEventsInputSchema)
      .output(eventIterator(AgentEventSchema)),
  },
  playbook: {
    listMoves: oc
      .route({
        method: 'GET',
        path: '/playbook/moves',
        summary: 'List shared playbook move cards (one per move key, sorted by name)',
      })
      .output(ListMovesOutputSchema),
    createMove: oc
      .route({
        method: 'POST',
        path: '/playbook/moves',
        summary: 'Create a new shared move with v1 proposed version (optionally start build)',
      })
      .input(CreateMoveInputSchema)
      .output(CreateMoveOutputSchema),
    getMove: oc
      .route({
        method: 'GET',
        path: '/playbook/moves/{moveId}',
        summary: 'Get move detail with all versions (newest first) and their review runs/samples',
      })
      .input(GetMoveInputSchema)
      .output(MoveDetailSchema),
    resolveSceneNeed: oc
      .route({
        method: 'POST',
        path: '/playbook/resolve-scene-need',
        summary: 'Pull a matching existing move or create a new proposed move and enqueue build',
      })
      .input(SceneNeedInputSchema)
      .output(ResolveSceneNeedOutputSchema),
    buildVersion: oc
      .route({
        method: 'POST',
        path: '/playbook/versions/{versionId}/build',
        summary: 'Enqueue playbook-move:start for an idle or failed proposed version',
      })
      .input(BuildMoveVersionInputSchema)
      .output(BuildMoveVersionOutputSchema),
    approveVersion: oc
      .route({
        method: 'POST',
        path: '/playbook/versions/{versionId}/approve',
        summary: 'Approve a proposed and ready checklist-passed version (resumes paused run)',
      })
      .input(ApproveMoveVersionInputSchema)
      .output(ApproveMoveVersionOutputSchema),
    rejectVersion: oc
      .route({
        method: 'POST',
        path: '/playbook/versions/{versionId}/reject',
        summary: 'Reject a proposed version (never an approved version)',
      })
      .input(RejectMoveVersionInputSchema)
      .output(RejectMoveVersionOutputSchema),
    reviseMove: oc
      .route({
        method: 'POST',
        path: '/playbook/moves/{moveId}/revise',
        summary: 'Create v(n+1) proposed version from latest spec and enqueue build',
      })
      .input(ReviseMoveInputSchema)
      .output(ReviseMoveOutputSchema),
    retryMoveBuild: oc
      .route({
        method: 'POST',
        path: '/playbook/versions/{versionId}/retry',
        summary: 'Targeted retry of failedTask from Postgres checkpoint (guards exhausted loop)',
      })
      .input(RetryMoveBuildInputSchema)
      .output(RetryMoveBuildOutputSchema),
    moveEvents: oc
      .route({
        method: 'GET',
        path: '/playbook/versions/{versionId}/events',
        summary: 'Stream move-build job events via SSE (resumable by seq, survives retries)',
      })
      .input(MoveEventsInputSchema)
      .output(eventIterator(AgentEventSchema)),
    createMoveUse: oc
      .route({
        method: 'POST',
        path: '/playbook/uses',
        summary: 'Validate and persist a cut use of a pinned move version as data',
      })
      .input(CreateMoveUseInputSchema)
      .output(MoveUseSchema),
    listMoveUses: oc
      .route({
        method: 'GET',
        path: '/playbook/versions/{versionId}/uses',
        summary: 'List all recorded cut MoveUses pinned to a move version',
      })
      .input(ListMoveUsesInputSchema)
      .output(ListMoveUsesOutputSchema),
  },
  episodes: {
    get: oc
      .route({
        method: 'GET',
        path: '/episodes/{episodeId}',
        summary:
          'Get episode detail: status, line position, steps, outputs, cuts, and composition readiness',
      })
      .input(GetEpisodeInputSchema)
      .output(EpisodeDetailSchema),
    produce: oc
      .route({
        method: 'POST',
        path: '/episodes/{episodeId}/produce',
        summary: 'Start producing a planned or cancelled episode (queues admission)',
      })
      .input(ProduceEpisodeInputSchema)
      .output(ProduceEpisodeOutputSchema),
    approveOutput: oc
      .route({
        method: 'POST',
        path: '/episodes/{episodeId}/outputs/{outputId}/approve',
        summary: 'Approve a proposed owner output, releasing its step gate when it is the last',
      })
      .input(ApproveEpisodeOutputInputSchema)
      .output(ApproveEpisodeOutputOutputSchema),
    rework: oc
      .route({
        method: 'POST',
        path: '/episodes/{episodeId}/steps/{step}/rework',
        summary: 'Rework a started episode step, closing the active run and queueing a new one',
      })
      .input(ReworkEpisodeInputSchema)
      .output(ReworkEpisodeOutputSchema),
    retry: oc
      .route({
        method: 'POST',
        path: '/episodes/{episodeId}/retry',
        summary: 'Retry a transiently failed episode task on the same thread',
      })
      .input(RetryEpisodeInputSchema)
      .output(RetryEpisodeOutputSchema),
    cancel: oc
      .route({
        method: 'POST',
        path: '/episodes/{episodeId}/cancel',
        summary: 'Cancel a waiting, producing, or held episode and close its run',
      })
      .input(CancelEpisodeInputSchema)
      .output(CancelEpisodeOutputSchema),
    events: oc
      .route({
        method: 'GET',
        path: '/episodes/{episodeId}/events',
        summary: 'Stream episode production job events via SSE (resumable by seq)',
      })
      .input(EpisodeEventsInputSchema)
      .output(eventIterator(AgentEventSchema)),
    composition: oc
      .route({
        method: 'GET',
        path: '/episodes/{episodeId}/composition',
        summary: 'Composition props for the player and draft render, or null before cut-renders',
      })
      .input(EpisodeCompositionInputSchema)
      .output(EpisodeCompositionPropsSchema.nullable()),
  },
  production: {
    getSettings: oc
      .route({
        method: 'GET',
        path: '/production/settings',
        summary: 'Get production settings (episodes in production and review rounds)',
      })
      .output(ProductionSettingsSchema),
    updateSettings: oc
      .route({
        method: 'PUT',
        path: '/production/settings',
        summary: 'Update the sent production settings and admit waiting episodes',
      })
      .input(UpdateProductionSettingsInputSchema)
      .output(ProductionSettingsSchema),
  },
  newItemDefaults: {
    get: oc
      .route({
        method: 'GET',
        path: '/settings/new-item-defaults',
        summary: 'Get what new channels and series start with',
      })
      .output(NewItemDefaultsSchema),
    update: oc
      .route({
        method: 'PUT',
        path: '/settings/new-item-defaults',
        summary: 'Update the sent defaults for new channels and series',
      })
      .input(UpdateNewItemDefaultsInputSchema)
      .output(NewItemDefaultsSchema),
  },
  assistant: {
    getThread: oc
      .route({
        method: 'GET',
        path: '/assistant/threads/{threadId}',
        summary: 'Read an assistant thread with its turns, messages, and proposals',
      })
      .input(GetAssistantThreadInputSchema)
      .output(AssistantThreadDetailSchema),
    sendMessage: oc
      .route({
        method: 'POST',
        path: '/assistant/threads/{threadId}/messages',
        summary: 'Send an owner message: persists a queued turn and enqueues assistant:turn',
      })
      .input(SendAssistantMessageInputSchema)
      .output(SendAssistantMessageOutputSchema),
    cancelTurn: oc
      .route({
        method: 'POST',
        path: '/assistant/turns/{turnId}/cancel',
        summary: 'Cancel a queued or running assistant turn and its run atomically',
      })
      .input(CancelAssistantTurnInputSchema)
      .output(CancelAssistantTurnOutputSchema),
    steerTurn: oc
      .route({
        method: 'POST',
        path: '/assistant/turns/{turnId}/steer',
        summary: 'Queue an owner steering message for the next graph step of a running turn',
      })
      .input(SteerAssistantTurnInputSchema)
      .output(SteerAssistantTurnOutputSchema),
    stream: oc
      .route({
        method: 'GET',
        path: '/assistant/runs/{runId}/stream',
        summary: 'Stream assistant turn events via oRPC WebSocket (resumable by seq)',
      })
      .input(AssistantStreamInputSchema)
      .output(eventIterator(AgentEventSchema)),
    listProposals: oc
      .route({
        method: 'GET',
        path: '/assistant/threads/{threadId}/proposals',
        summary: 'List every proposal of an assistant thread with its actions',
      })
      .input(ListAssistantProposalsInputSchema)
      .output(ListAssistantProposalsOutputSchema),
    listOpenProposals: oc
      .route({
        method: 'GET',
        path: '/assistant/proposals/open',
        summary: 'List open proposals targeting an item, for Proposed change badges',
      })
      .input(ListOpenProposalsInputSchema)
      .output(ListOpenProposalsOutputSchema),
    applyProposal: oc
      .route({
        method: 'POST',
        path: '/assistant/proposals/{proposalId}/apply',
        summary: 'Apply a held proposal through the domain application services (owner wins)',
      })
      .input(ApplyProposalInputSchema)
      .output(ApplyProposalOutputSchema),
    discardProposal: oc
      .route({
        method: 'POST',
        path: '/assistant/proposals/{proposalId}/discard',
        summary: 'Discard an open proposal with zero domain writes',
      })
      .input(DiscardProposalInputSchema)
      .output(DiscardProposalOutputSchema),
    undoAction: oc
      .route({
        method: 'POST',
        path: '/assistant/actions/{actionId}/undo',
        summary: 'Undo an applied quick-write action when its target is unchanged since',
      })
      .input(UndoActionInputSchema)
      .output(UndoActionOutputSchema),
    listActions: oc
      .route({
        method: 'GET',
        path: '/assistant/catalogue',
        summary: 'List the single action catalogue shared by the UI and assistant tools',
      })
      .output(ListCatalogueActionsOutputSchema),
    runTool: oc
      .route({
        method: 'POST',
        path: '/assistant/tools/{actionId}',
        summary: 'Execute one catalogue tool for a running assistant turn (the worker tool port)',
      })
      .input(RunAssistantToolInputSchema)
      .output(RunAssistantToolOutputSchema),
  },
};

export type AppContract = typeof contract;
