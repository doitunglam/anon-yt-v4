import {
  NEW_ITEM_DEFAULTS,
  type NewItemDefaults,
  type UpdateNewItemDefaultsInput,
} from '@aio/contract';
import { vi } from 'vitest';
import type {
  AgentEvent,
  ApproveJobInput,
  ApproveMoveVersionInput,
  ApproveMoveVersionOutput,
  ApproveSeriesPlanInput,
  ApproveSeriesPlanOutput,
  BuildMoveVersionInput,
  BuildMoveVersionOutput,
  CancelJobInput,
  ChannelDetail,
  ChannelSummary,
  CreateChannelInput,
  CreateJobInput,
  CreateJobOutput,
  CreateMoveInput,
  CreateMoveOutput,
  CreateMoveUseInput,
  CreateSeriesInput,
  DeleteChannelInput,
  DeleteSeriesInput,
  FieldValuesOutput,
  GetChannelInput,
  GetFieldValuesInput,
  GetJobInput,
  GetMoveInput,
  GetSeriesInput,
  HealthStatus,
  Job,
  JobEventsInput,
  ListMoveUsesInput,
  ListPresetsOutput,
  ListSeriesInput,
  MoveCard,
  MoveDetail,
  MoveEventsInput,
  MoveUse,
  MoveVersionDetail,
  OkOutput,
  RejectMoveVersionInput,
  RejectMoveVersionOutput,
  ResolveSceneNeedOutput,
  RetryMoveBuildInput,
  RetryMoveBuildOutput,
  RetrySeriesPlanTaskInput,
  RetrySeriesPlanTaskOutput,
  ReviseMoveInput,
  ReviseMoveOutput,
  ReworkSeriesPlanInput,
  ReworkSeriesPlanOutput,
  SceneNeedInput,
  SeriesDetail,
  SeriesPlanEventsInput,
  SeriesSummary,
  SetFieldDefinitionsInput,
  SetFieldValuesInput,
  SetStepReviewInput,
  StartSeriesPlanInput,
  StartSeriesPlanOutput,
  UpdateChannelInput,
  UpdateOutputPlanInput,
  UpdateSeriesInput,
} from '@aio/contract';
import type { ApiClient } from '../shared/api';

export interface ControlledEventStream {
  iterable: AsyncIterable<AgentEvent>;
  push: (event: AgentEvent) => void;
  finish: () => void;
  fail: (error: Error) => void;
}

export function createControlledEventStream(): ControlledEventStream {
  const queue: AgentEvent[] = [];
  let done = false;
  let failure: Error | null = null;
  let waiting: {
    resolve: (result: IteratorResult<AgentEvent>) => void;
    reject: (reason: unknown) => void;
  } | null = null;

  const iterable: AsyncIterable<AgentEvent> = {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<AgentEvent>> {
          if (queue.length > 0) {
            const value = queue.shift()!;
            return Promise.resolve({ value, done: false });
          }
          if (failure) {
            const err = failure;
            failure = null;
            return Promise.reject(err);
          }
          if (done) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise((resolve, reject) => {
            waiting = { resolve, reject };
          });
        },
        return(): Promise<IteratorResult<AgentEvent>> {
          done = true;
          if (waiting) {
            const w = waiting;
            waiting = null;
            w.resolve({ value: undefined, done: true });
          }
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };

  return {
    iterable,
    push(event: AgentEvent) {
      if (done) return;
      if (waiting) {
        const w = waiting;
        waiting = null;
        w.resolve({ value: event, done: false });
      } else {
        queue.push(event);
      }
    },
    finish() {
      done = true;
      if (waiting) {
        const w = waiting;
        waiting = null;
        w.resolve({ value: undefined, done: true });
      }
    },
    fail(error: Error) {
      if (waiting) {
        const w = waiting;
        waiting = null;
        w.reject(error);
      } else {
        failure = error;
      }
    },
  };
}

export function makeDefaultChannelDetail(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return {
    id: 'ch_1',
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
    language: 'English',
    outputPlan: {
      salvage: 'ai',
      types: [
        {
          id: 'out_series',
          name: 'Series plan',
          kind: 'series-plan',
          step: 'topic',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
        {
          id: 'out_research',
          name: 'Research',
          kind: 'fact-sheet',
          step: 'investigation',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
        {
          id: 'out_script',
          name: 'Script',
          kind: 'script',
          step: 'script',
          brief: '',
          checklist: [],
          partChecklist: [],
          approver: 'owner',
          settings: {},
        },
        {
          id: 'out_vo',
          name: 'Voice-over',
          kind: 'voice-over',
          step: 'script',
          brief: '',
          checklist: ['Check pacing'],
          partChecklist: [],
          approver: 'agent',
          settings: {},
        },
      ],
    },
    planValidation: { valid: true, refusal: null, problems: [] },
    reviewMap: {
      steps: [
        { step: 'topic', mode: 'owner', outputCount: 1, ownerApprovedCount: 1 },
        { step: 'investigation', mode: 'owner', outputCount: 1, ownerApprovedCount: 1 },
        { step: 'script', mode: 'owner', outputCount: 2, ownerApprovedCount: 1 },
        { step: 'material', mode: 'auto', outputCount: 0, ownerApprovedCount: 0 },
        { step: 'assembly', mode: 'auto', outputCount: 0, ownerApprovedCount: 0 },
      ],
      fullVibe: false,
    },
    fieldDefinitions: [],
    channelFieldValues: {},
    activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

// A fixture copy of the server output-kind metadata.
const VOICE_OVER_CORE_CHECKLIST: readonly string[] = [
  'Audio levels are consistent with no clipping or background noise',
  'Pronunciation of tickers, names, and numbers matches the script',
  'Pacing and pauses leave clean room for visual cuts',
];

const VIDEO_CORE_CHECKLIST: readonly string[] = [
  'Audio and visual cuts stay in sync from intro to outro',
  'Every claim and graphic matches the approved script and fact sheet',
  'No missing frames, placeholder text, or render artifacts',
];

const OUTPUT_KINDS_METADATA: ListPresetsOutput['outputKinds'] = [
  {
    id: 'series-plan',
    label: 'Series plan',
    step: 'topic',
    parts: false,
    needs: [],
    max: 1,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'fact-sheet',
    label: 'Fact sheet',
    step: 'investigation',
    parts: false,
    needs: ['series-plan'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'clippings',
    label: 'Clippings',
    step: 'investigation',
    parts: true,
    needs: ['fact-sheet'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'script',
    label: 'Script',
    step: 'script',
    parts: false,
    needs: ['fact-sheet'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'voice-over',
    label: 'Voice-over',
    step: 'script',
    parts: true,
    needs: ['script'],
    max: null,
    defaultChecklist: [...VOICE_OVER_CORE_CHECKLIST],
    defaultPartChecklist: [],
  },
  {
    id: 'shot-list',
    label: 'Shot list',
    step: 'script',
    parts: false,
    needs: ['voice-over', 'clippings'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'moves',
    label: 'Moves',
    step: 'material',
    parts: true,
    needs: ['shot-list'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'cut-renders',
    label: 'Cut renders',
    step: 'material',
    parts: true,
    needs: ['shot-list', 'moves'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'video',
    label: 'Video',
    step: 'assembly',
    parts: false,
    needs: ['cut-renders', 'voice-over'],
    max: null,
    defaultChecklist: [...VIDEO_CORE_CHECKLIST],
    defaultPartChecklist: [],
  },
  {
    id: 'package',
    label: 'Package',
    step: 'assembly',
    parts: false,
    needs: ['script'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'thumbnail',
    label: 'Thumbnail',
    step: 'assembly',
    parts: false,
    needs: ['script'],
    max: 2,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'shorts',
    label: 'Shorts',
    step: 'assembly',
    parts: true,
    needs: ['video'],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'document',
    label: 'Document',
    step: 'any',
    parts: false,
    needs: [],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
  {
    id: 'fields',
    label: 'Fields',
    step: 'any',
    parts: false,
    needs: [],
    max: null,
    defaultChecklist: [],
    defaultPartChecklist: [],
  },
];

export function makeDefaultPresets(): ListPresetsOutput {
  return {
    presets: [
      {
        id: 'finance',
        label: 'Finance',
        description: 'Finance channel preset',
        outputCount: 14,
        fields: [
          {
            key: 'target-audience',
            label: 'Target audience',
            level: 'channel',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'disclaimer-tagline',
            label: 'Disclaimer tagline',
            level: 'channel',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'house-tone',
            label: 'House tone',
            level: 'channel',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'core-thesis',
            label: 'Core thesis',
            level: 'series',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'key-tickers',
            label: 'Key tickers',
            level: 'series',
            kind: 'lines',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'episode-angle',
            label: 'Episode angle',
            level: 'episode',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'primary-sources',
            label: 'Primary sources',
            level: 'episode',
            kind: 'lines',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'key-numbers',
            label: 'Key numbers',
            level: 'episode',
            kind: 'lines',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
        ],
      },
      {
        id: 'custom',
        label: 'Custom',
        description: 'Empty output plan',
        outputCount: 0,
        fields: [
          {
            key: 'target-audience',
            label: 'Target audience',
            level: 'channel',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'house-tone',
            label: 'House tone',
            level: 'channel',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'core-thesis',
            label: 'Core thesis',
            level: 'series',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          {
            key: 'episode-angle',
            label: 'Episode angle',
            level: 'episode',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
        ],
      },
    ] as unknown as ListPresetsOutput['presets'],
    steps: [
      { id: 'topic', order: 1, label: 'Topic' },
      { id: 'investigation', order: 2, label: 'Investigation' },
      { id: 'script', order: 3, label: 'Script' },
      { id: 'material', order: 4, label: 'Material' },
      { id: 'assembly', order: 5, label: 'Assembly' },
    ],
    outputKinds: OUTPUT_KINDS_METADATA.map((kind) => ({
      ...kind,
      needs: [...kind.needs],
      defaultChecklist: [...kind.defaultChecklist],
      defaultPartChecklist: [...kind.defaultPartChecklist],
    })),
  };
}

export function makeDefaultSeriesSummary(overrides: Partial<SeriesSummary> = {}): SeriesSummary {
  return {
    id: 'ser_1',
    channelId: 'ch_1',
    title: 'Hidden Balance Sheets',
    topic: 'How off-balance-sheet leases distort leverage ratios',
    episodeCount: 3,
    planStatus: 'none',
    plannedEpisodeCount: 0,
    activeRunId: null,
    failedTask: null,
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

export function makeDefaultSeriesDetail(overrides: Partial<SeriesDetail> = {}): SeriesDetail {
  return {
    id: 'ser_1',
    channelId: 'ch_1',
    title: 'Hidden Balance Sheets',
    topic: 'How off-balance-sheet leases distort leverage ratios',
    episodeCount: 3,
    planStatus: 'none',
    plan: null,
    reviewRun: null,
    activeRunId: null,
    failedTask: null,
    failedError: null,
    episodes: [],
    fieldDefinitions: [],
    fieldValues: {},
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

export function makeDefaultMoveVersionDetail(
  overrides: Partial<MoveVersionDetail> = {},
): MoveVersionDetail {
  return {
    id: 'mv_1',
    moveId: 'move_1',
    versionNumber: 1,
    status: 'approved',
    buildStatus: 'ready',
    intent: 'Land one defining figure cleanly on screen.',
    evidenceTypes: ['magnitude'],
    useWhen: 'A single figure carries the beat.',
    avoidWhen: 'Comparing multiple figures side by side.',
    carries: 'graphic',
    family: 'document',
    slots: [
      { name: 'value', material: 'figure', maxChars: 24, required: true },
      { name: 'label', material: 'phrase', maxChars: 48, required: false },
    ],
    variants: ['default', 'compact'],
    beats: [
      { name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 },
      { name: 'settle', anchor: 'none', timing: 'fast', holdSec: 0.8 },
    ],
    sample: {
      narrationText: 'Revenue climbed to four point two billion this quarter.',
      variant: 'default',
      fills: [
        { slot: 'value', kind: 'figure', text: '$4.2B', refs: ['F1'] },
        { slot: 'label', kind: 'phrase', text: 'Quarterly Revenue', refs: [] },
      ],
      anchors: [{ beat: 'land', wordIndex: 3 }],
    },
    reviewRun: {
      passed: true,
      rounds: [
        {
          round: 1,
          allPassed: true,
          checks: [
            {
              criterion:
                'Move name, intent, and slots are general and contain no episode, company, or specific number',
              passed: true,
              note: 'General and reusable',
            },
          ],
        },
      ],
    },
    notes: null,
    activeRunId: 'run_pb_1',
    retryCount: 0,
    failedTask: null,
    failedError: null,
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

export function makeDefaultMoveCard(overrides: Partial<MoveCard> = {}): MoveCard {
  return {
    moveId: 'move_1',
    versionId: 'mv_1',
    key: 'number-lands',
    name: 'Number Lands',
    versionNumber: 1,
    status: 'approved',
    buildStatus: 'ready',
    intent: 'Land one defining figure cleanly on screen.',
    evidenceTypes: ['magnitude'],
    useWhen: 'A single figure carries the beat.',
    avoidWhen: 'Comparing multiple figures side by side.',
    carries: 'graphic',
    family: 'document',
    slots: [
      { name: 'value', material: 'figure', maxChars: 24, required: true },
      { name: 'label', material: 'phrase', maxChars: 48, required: false },
    ],
    variants: ['default', 'compact'],
    beats: [
      { name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 },
      { name: 'settle', anchor: 'none', timing: 'fast', holdSec: 0.8 },
    ],
    failedTask: null,
    ...overrides,
  };
}

export function makeDefaultMoveDetail(overrides: Partial<MoveDetail> = {}): MoveDetail {
  const version = makeDefaultMoveVersionDetail();
  return {
    id: 'move_1',
    key: 'number-lands',
    name: 'Number Lands',
    activeVersionId: version.id,
    versions: [version],
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

export function makeDefaultMoveUse(overrides: Partial<MoveUse> = {}): MoveUse {
  return {
    id: 'mu_1',
    moveVersionId: 'mv_1',
    cutRef: 'cut_01',
    episodeId: null,
    variant: 'compact',
    fills: [
      { slot: 'value', kind: 'figure', text: '$9.8M', refs: ['F2'] },
      { slot: 'label', kind: 'phrase', text: 'Net Margin', refs: [] },
    ],
    anchors: [{ beat: 'land', wordIndex: 2 }],
    createdAt: '2026-11-29T10:05:00Z',
    updatedAt: '2026-11-29T10:05:00Z',
    ...overrides,
  };
}

export function createMockApiClient(
  overrides: {
    healthGet?: () => Promise<HealthStatus>;
    jobsCreate?: (input: CreateJobInput) => Promise<CreateJobOutput>;
    jobsGet?: (input: GetJobInput) => Promise<Job>;
    jobsList?: () => Promise<Job[]>;
    jobsEvents?: (
      input: JobEventsInput,
      options?: { signal?: AbortSignal },
    ) => Promise<AsyncIterable<AgentEvent>>;
    jobsApprove?: (input: ApproveJobInput) => Promise<OkOutput>;
    jobsCancel?: (input: CancelJobInput) => Promise<OkOutput>;
    newItemDefaultsGet?: () => Promise<NewItemDefaults>;
    channelsList?: () => Promise<ChannelSummary[]>;
    channelsListPresets?: () => Promise<ListPresetsOutput>;
    channelsCreate?: (input: CreateChannelInput) => Promise<ChannelDetail>;
    channelsGet?: (input: GetChannelInput) => Promise<ChannelDetail>;
    channelsUpdate?: (input: UpdateChannelInput) => Promise<ChannelDetail>;
    channelsDelete?: (input: DeleteChannelInput) => Promise<OkOutput>;
    channelsUpdateOutputPlan?: (input: UpdateOutputPlanInput) => Promise<ChannelDetail>;
    channelsSetStepReview?: (input: SetStepReviewInput) => Promise<ChannelDetail>;
    channelsSetFieldDefinitions?: (input: SetFieldDefinitionsInput) => Promise<ChannelDetail>;
    channelsGetFieldValues?: (input: GetFieldValuesInput) => Promise<FieldValuesOutput>;
    channelsSetFieldValues?: (input: SetFieldValuesInput) => Promise<FieldValuesOutput>;
    seriesList?: (input: ListSeriesInput) => Promise<SeriesSummary[]>;
    seriesCreate?: (input: CreateSeriesInput) => Promise<SeriesDetail>;
    seriesGet?: (input: GetSeriesInput) => Promise<SeriesDetail>;
    seriesUpdate?: (input: UpdateSeriesInput) => Promise<SeriesDetail>;
    seriesDelete?: (input: DeleteSeriesInput) => Promise<OkOutput>;
    seriesStartPlan?: (input: StartSeriesPlanInput) => Promise<StartSeriesPlanOutput>;
    seriesApprovePlan?: (input: ApproveSeriesPlanInput) => Promise<ApproveSeriesPlanOutput>;
    seriesReworkPlan?: (input: ReworkSeriesPlanInput) => Promise<ReworkSeriesPlanOutput>;
    seriesRetryPlanTask?: (input: RetrySeriesPlanTaskInput) => Promise<RetrySeriesPlanTaskOutput>;
    seriesPlanEvents?: (
      input: SeriesPlanEventsInput,
      options?: { signal?: AbortSignal },
    ) => Promise<AsyncIterable<AgentEvent>>;
    playbookListMoves?: () => Promise<MoveCard[]>;
    playbookCreateMove?: (input: CreateMoveInput) => Promise<CreateMoveOutput>;
    playbookGetMove?: (input: GetMoveInput) => Promise<MoveDetail>;
    playbookResolveSceneNeed?: (input: SceneNeedInput) => Promise<ResolveSceneNeedOutput>;
    playbookBuildVersion?: (input: BuildMoveVersionInput) => Promise<BuildMoveVersionOutput>;
    playbookApproveVersion?: (input: ApproveMoveVersionInput) => Promise<ApproveMoveVersionOutput>;
    playbookRejectVersion?: (input: RejectMoveVersionInput) => Promise<RejectMoveVersionOutput>;
    playbookReviseMove?: (input: ReviseMoveInput) => Promise<ReviseMoveOutput>;
    playbookRetryMoveBuild?: (input: RetryMoveBuildInput) => Promise<RetryMoveBuildOutput>;
    playbookMoveEvents?: (
      input: MoveEventsInput,
      options?: { signal?: AbortSignal },
    ) => Promise<AsyncIterable<AgentEvent>>;
    playbookCreateMoveUse?: (input: CreateMoveUseInput) => Promise<MoveUse>;
    playbookListMoveUses?: (input: ListMoveUsesInput) => Promise<MoveUse[]>;
  } = {},
) {
  const healthGet = vi.fn(
    overrides.healthGet ?? (async () => ({ status: 'ok' as const, version: '0.0.1' })),
  );
  const jobsCreate = vi.fn(
    overrides.jobsCreate ?? (async (_input: CreateJobInput) => ({ runId: 'run-new-1' })),
  );
  const jobsGet = vi.fn(
    overrides.jobsGet ??
      (async (input: GetJobInput): Promise<Job> => ({
        runId: input.runId,
        status: 'running',
        createdAt: '2026-11-29T10:00:00Z',
        updatedAt: '2026-11-29T10:00:01Z',
      })),
  );
  const jobsList = vi.fn(overrides.jobsList ?? (async (): Promise<Job[]> => []));
  const jobsEvents = vi.fn(
    overrides.jobsEvents ??
      (async (_input: JobEventsInput): Promise<AsyncIterable<AgentEvent>> => {
        const stream = createControlledEventStream();
        stream.finish();
        return stream.iterable;
      }),
  );
  const jobsApprove = vi.fn(
    overrides.jobsApprove ?? (async (_input: ApproveJobInput) => ({ ok: true })),
  );
  const jobsCancel = vi.fn(
    overrides.jobsCancel ?? (async (_input: CancelJobInput) => ({ ok: true })),
  );

  const channelsList = vi.fn(overrides.channelsList ?? (async (): Promise<ChannelSummary[]> => []));
  const channelsListPresets = vi.fn(
    overrides.channelsListPresets ?? (async (): Promise<ListPresetsOutput> => makeDefaultPresets()),
  );
  const channelsCreate = vi.fn(
    overrides.channelsCreate ??
      (async (input: CreateChannelInput): Promise<ChannelDetail> =>
        makeDefaultChannelDetail({
          id: 'ch_new',
          name: input.name,
          niche: input.niche,
          description: input.description ?? '',
          language: input.language ?? 'English',
        })),
  );
  const channelsGet = vi.fn(
    overrides.channelsGet ??
      (async (input: GetChannelInput): Promise<ChannelDetail> =>
        makeDefaultChannelDetail({ id: input.channelId })),
  );
  const channelsUpdate = vi.fn(
    overrides.channelsUpdate ??
      (async (input: UpdateChannelInput): Promise<ChannelDetail> =>
        makeDefaultChannelDetail({
          id: input.channelId,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.language !== undefined ? { language: input.language } : {}),
        })),
  );
  const channelsDelete = vi.fn(
    overrides.channelsDelete ?? (async (_input: DeleteChannelInput) => ({ ok: true })),
  );
  const channelsUpdateOutputPlan = vi.fn(
    overrides.channelsUpdateOutputPlan ??
      (async (input: UpdateOutputPlanInput): Promise<ChannelDetail> =>
        makeDefaultChannelDetail({ id: input.channelId })),
  );
  const channelsSetStepReview = vi.fn(
    overrides.channelsSetStepReview ??
      (async (input: SetStepReviewInput): Promise<ChannelDetail> =>
        makeDefaultChannelDetail({ id: input.channelId })),
  );
  const channelsSetFieldDefinitions = vi.fn(
    overrides.channelsSetFieldDefinitions ??
      (async (input: SetFieldDefinitionsInput): Promise<ChannelDetail> =>
        makeDefaultChannelDetail({ id: input.channelId })),
  );
  const channelsGetFieldValues = vi.fn(
    overrides.channelsGetFieldValues ??
      (async (input: GetFieldValuesInput): Promise<FieldValuesOutput> => ({
        channelId: input.channelId,
        level: input.level,
        entityId: input.entityId,
        values: {},
      })),
  );
  const channelsSetFieldValues = vi.fn(
    overrides.channelsSetFieldValues ??
      (async (input: SetFieldValuesInput): Promise<FieldValuesOutput> => ({
        channelId: input.channelId,
        level: input.level,
        entityId: input.entityId,
        values: Object.fromEntries(
          Object.entries(input.values).filter(
            (entry): entry is [string, string | string[]] => entry[1] !== null,
          ),
        ),
      })),
  );

  const seriesList = vi.fn(
    overrides.seriesList ?? (async (_input: ListSeriesInput): Promise<SeriesSummary[]> => []),
  );
  const seriesCreate = vi.fn(
    overrides.seriesCreate ??
      (async (input: CreateSeriesInput): Promise<SeriesDetail> =>
        makeDefaultSeriesDetail({
          id: 'ser_new',
          channelId: input.channelId,
          title: input.title,
          topic: input.topic ?? '',
          episodeCount: input.episodeCount ?? 5,
        })),
  );
  const seriesGet = vi.fn(
    overrides.seriesGet ??
      (async (input: GetSeriesInput): Promise<SeriesDetail> =>
        makeDefaultSeriesDetail({ id: input.seriesId })),
  );
  const seriesUpdate = vi.fn(
    overrides.seriesUpdate ??
      (async (input: UpdateSeriesInput): Promise<SeriesDetail> =>
        makeDefaultSeriesDetail({
          id: input.seriesId,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.topic !== undefined ? { topic: input.topic } : {}),
          ...(input.episodeCount !== undefined ? { episodeCount: input.episodeCount } : {}),
        })),
  );
  const seriesDelete = vi.fn(
    overrides.seriesDelete ?? (async (_input: DeleteSeriesInput) => ({ ok: true })),
  );
  const seriesStartPlan = vi.fn(
    overrides.seriesStartPlan ??
      (async (input: StartSeriesPlanInput): Promise<StartSeriesPlanOutput> => ({
        runId: 'run_series_1',
        series: makeDefaultSeriesDetail({
          id: input.seriesId,
          planStatus: 'drafting',
          activeRunId: 'run_series_1',
        }),
      })),
  );
  const seriesApprovePlan = vi.fn(
    overrides.seriesApprovePlan ??
      (async (_input: ApproveSeriesPlanInput): Promise<ApproveSeriesPlanOutput> => ({
        ok: true,
        runId: 'run_series_1',
      })),
  );
  const seriesReworkPlan = vi.fn(
    overrides.seriesReworkPlan ??
      (async (input: ReworkSeriesPlanInput): Promise<ReworkSeriesPlanOutput> => ({
        runId: 'run_series_2',
        series: makeDefaultSeriesDetail({
          id: input.seriesId,
          planStatus: 'drafting',
          activeRunId: 'run_series_2',
        }),
      })),
  );
  const seriesRetryPlanTask = vi.fn(
    overrides.seriesRetryPlanTask ??
      (async (_input: RetrySeriesPlanTaskInput): Promise<RetrySeriesPlanTaskOutput> => ({
        runId: 'run_series_1',
        failedTask: 'series.plan.review',
      })),
  );
  const seriesPlanEvents = vi.fn(
    overrides.seriesPlanEvents ??
      (async (_input: SeriesPlanEventsInput): Promise<AsyncIterable<AgentEvent>> => {
        const stream = createControlledEventStream();
        stream.finish();
        return stream.iterable;
      }),
  );

  const playbookListMoves = vi.fn(
    overrides.playbookListMoves ?? (async (): Promise<MoveCard[]> => []),
  );
  const playbookCreateMove = vi.fn(
    overrides.playbookCreateMove ??
      (async (input: CreateMoveInput): Promise<CreateMoveOutput> => ({
        move: makeDefaultMoveDetail({ key: input.key, name: input.name }),
        runId: input.startBuild ? 'run_pb_new' : null,
      })),
  );
  const playbookGetMove = vi.fn(
    overrides.playbookGetMove ??
      (async (input: GetMoveInput): Promise<MoveDetail> =>
        makeDefaultMoveDetail({ id: input.moveId })),
  );
  const playbookResolveSceneNeed = vi.fn(
    overrides.playbookResolveSceneNeed ??
      (async (): Promise<ResolveSceneNeedOutput> => ({
        outcome: 'pulled',
        matchedMove: makeDefaultMoveCard(),
        matchedVersionId: 'mv_1',
        suggestedVariant: 'default',
        candidates: [makeDefaultMoveCard()],
      })),
  );
  const playbookBuildVersion = vi.fn(
    overrides.playbookBuildVersion ??
      (async (input: BuildMoveVersionInput): Promise<BuildMoveVersionOutput> => ({
        runId: 'run_pb_build',
        version: makeDefaultMoveVersionDetail({
          id: input.versionId,
          status: 'proposed',
          buildStatus: 'building',
          activeRunId: 'run_pb_build',
        }),
      })),
  );
  const playbookApproveVersion = vi.fn(
    overrides.playbookApproveVersion ??
      (async (): Promise<ApproveMoveVersionOutput> => ({
        ok: true,
        runId: 'run_pb_1',
        status: 'proposed',
      })),
  );
  const playbookRejectVersion = vi.fn(
    overrides.playbookRejectVersion ??
      (async (input: RejectMoveVersionInput): Promise<RejectMoveVersionOutput> => ({
        ok: true,
        version: makeDefaultMoveVersionDetail({
          id: input.versionId,
          status: 'rejected',
          buildStatus: 'idle',
        }),
      })),
  );
  const playbookReviseMove = vi.fn(
    overrides.playbookReviseMove ??
      (async (input: ReviseMoveInput): Promise<ReviseMoveOutput> => ({
        runId: 'run_pb_revise',
        version: makeDefaultMoveVersionDetail({
          id: 'mv_2',
          moveId: input.moveId,
          versionNumber: 2,
          status: 'proposed',
          buildStatus: 'building',
          notes: input.notes,
          sample: null,
          reviewRun: null,
          activeRunId: 'run_pb_revise',
        }),
      })),
  );
  const playbookRetryMoveBuild = vi.fn(
    overrides.playbookRetryMoveBuild ??
      (async (): Promise<RetryMoveBuildOutput> => ({
        runId: 'run_pb_1',
        failedTask: 'playbook.move.review',
      })),
  );
  const playbookMoveEvents = vi.fn(
    overrides.playbookMoveEvents ??
      (async (_input: MoveEventsInput): Promise<AsyncIterable<AgentEvent>> => {
        const stream = createControlledEventStream();
        stream.finish();
        return stream.iterable;
      }),
  );
  const playbookCreateMoveUse = vi.fn(
    overrides.playbookCreateMoveUse ??
      (async (input: CreateMoveUseInput): Promise<MoveUse> =>
        makeDefaultMoveUse({
          id: 'mu_new',
          moveVersionId: input.moveVersionId,
          cutRef: input.cutRef,
          episodeId: input.episodeId ?? null,
          variant: input.variant,
          fills: input.fills,
          anchors: input.anchors,
        })),
  );
  const playbookListMoveUses = vi.fn(
    overrides.playbookListMoveUses ?? (async (_input: ListMoveUsesInput): Promise<MoveUse[]> => []),
  );

  const client = {
    health: {
      get: healthGet,
    },
    jobs: {
      create: jobsCreate,
      get: jobsGet,
      list: jobsList,
      events: jobsEvents,
      approve: jobsApprove,
      cancel: jobsCancel,
    },
    newItemDefaults: {
      get: overrides.newItemDefaultsGet ?? (async () => ({ ...NEW_ITEM_DEFAULTS })),
      update: async (input: UpdateNewItemDefaultsInput) => ({ ...NEW_ITEM_DEFAULTS, ...input }),
    },
    channels: {
      list: channelsList,
      listPresets: channelsListPresets,
      create: channelsCreate,
      get: channelsGet,
      update: channelsUpdate,
      delete: channelsDelete,
      updateOutputPlan: channelsUpdateOutputPlan,
      setStepReview: (input: SetStepReviewInput) => channelsSetStepReview(input),
      setFieldDefinitions: channelsSetFieldDefinitions,
      getFieldValues: channelsGetFieldValues,
      setFieldValues: channelsSetFieldValues,
    },
    series: {
      list: seriesList,
      create: seriesCreate,
      get: seriesGet,
      update: seriesUpdate,
      delete: seriesDelete,
      startPlan: seriesStartPlan,
      approvePlan: seriesApprovePlan,
      reworkPlan: seriesReworkPlan,
      retryPlanTask: seriesRetryPlanTask,
      planEvents: seriesPlanEvents,
    },
    playbook: {
      listMoves: playbookListMoves,
      createMove: playbookCreateMove,
      getMove: playbookGetMove,
      resolveSceneNeed: playbookResolveSceneNeed,
      buildVersion: playbookBuildVersion,
      approveVersion: playbookApproveVersion,
      rejectVersion: playbookRejectVersion,
      reviseMove: playbookReviseMove,
      retryMoveBuild: playbookRetryMoveBuild,
      moveEvents: playbookMoveEvents,
      createMoveUse: playbookCreateMoveUse,
      listMoveUses: playbookListMoveUses,
    },
  } as unknown as ApiClient;

  return {
    client,
    spies: {
      healthGet,
      jobsCreate,
      jobsGet,
      jobsList,
      jobsEvents,
      jobsApprove,
      jobsCancel,
      channelsList,
      channelsListPresets,
      channelsCreate,
      channelsGet,
      channelsUpdate,
      channelsDelete,
      channelsUpdateOutputPlan,
      channelsSetStepReview,
      channelsSetFieldDefinitions,
      channelsGetFieldValues,
      channelsSetFieldValues,
      seriesList,
      seriesCreate,
      seriesGet,
      seriesUpdate,
      seriesDelete,
      seriesStartPlan,
      seriesApprovePlan,
      seriesReworkPlan,
      seriesRetryPlanTask,
      seriesPlanEvents,
      playbookListMoves,
      playbookCreateMove,
      playbookGetMove,
      playbookResolveSceneNeed,
      playbookBuildVersion,
      playbookApproveVersion,
      playbookRejectVersion,
      playbookReviseMove,
      playbookRetryMoveBuild,
      playbookMoveEvents,
      playbookCreateMoveUse,
      playbookListMoveUses,
    },
  };
}
